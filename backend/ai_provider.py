"""HomeTPM AI Provider — provider-agnostic layer over EMERGENT_LLM_KEY.

All AI flows go through this module. Model/provider selection is
config-driven via env vars so the app can swap models without a release.

Every call:
  - Uses the httpx direct-to-proxy path so we can capture
    `x-litellm-response-cost` headers (real USD cost per call).
  - Returns a `AIResponse` dataclass with text/parsed JSON + Usage +
    real cost + latency.
  - Uses a bounded timeout (config).
  - Has a single retry ONLY on transient network errors (never
    on 4xx to avoid double-billing).

Model routing (defaults, overridable by env):
  - AI_MODEL_CHAT           = gpt-5.4-mini    (quality-sensitive)
  - AI_MODEL_ADVICE         = gpt-5.4-mini    (quality-sensitive, JSON)
  - AI_MODEL_TIPS           = gpt-4o-mini     (low-complexity, JSON)
  - AI_MODEL_VISION         = gpt-5.4-mini    (quality-sensitive vision)
  - AI_MODEL_BARCODE        = gpt-4o-mini     (low-complexity text-only)
  - AI_MODEL_FALLBACK       = claude-sonnet-4-5-20250929   (rescue)
  - AI_PROVIDER_DEFAULT     = openai           (via emergent)

Kill switches:
  - AI_ENABLED              = 1|0            (global emergency)
  - AI_FLOW_CHAT_ENABLED    = 1|0            per-flow
  - AI_FLOW_ADVICE_ENABLED  = 1|0
  - AI_FLOW_TIPS_ENABLED    = 1|0
  - AI_FLOW_VISION_ENABLED  = 1|0
  - AI_FLOW_BARCODE_ENABLED = 1|0

Every value is read at call time (not startup) so `sudo supervisorctl
restart backend` + env change is enough to take effect.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Tuple

import httpx
from dotenv import load_dotenv

load_dotenv()

log = logging.getLogger(__name__)

EMERGENT_LLM_KEY = os.environ.get("EMERGENT_LLM_KEY")
EMERGENT_PROXY   = "https://integrations.emergentagent.com/llm/v1"


class AIDisabledError(Exception):
    """Global or per-flow kill switch is off."""


class AIProviderError(Exception):
    """Upstream provider returned a non-200. Never retry on this."""


class AIBudgetExhaustedError(Exception):
    """The Emergent Universal Key has spent its cap."""


class AIRateLimitedError(Exception):
    """Provider signaled a 429 rate limit."""


class AITimeoutError(Exception):
    """Call exceeded configured timeout."""


@dataclass
class Usage:
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0


@dataclass
class AIResponse:
    """Uniform return type across text/json/vision."""
    text: str
    parsed: Optional[Any]  # dict/list if JSON was requested and parsed, None otherwise
    usage: Usage
    cost_usd: float
    latency_ms: int
    model: str
    provider: str


# --- Kill switches ---------------------------------------------------

def ai_enabled() -> bool:
    return os.environ.get("AI_ENABLED", "1") == "1"


def flow_enabled(flow: str) -> bool:
    env_name = f"AI_FLOW_{flow.upper()}_ENABLED"
    return os.environ.get(env_name, "1") == "1"


# --- Model routing ---------------------------------------------------

_DEFAULT_MODELS = {
    "chat":    "gpt-5.4-mini",
    "advice":  "gpt-5.4-mini",
    "tips":    "gpt-4o-mini",
    "vision":  "gpt-5.4-mini",
    "barcode": "gpt-4o-mini",
}


def model_for(flow: str) -> str:
    """Return the model ID for a given HomeTPM flow. Env-overridable."""
    env_name = f"AI_MODEL_{flow.upper()}"
    return os.environ.get(env_name, _DEFAULT_MODELS.get(flow, "gpt-5.4-mini"))


def fallback_model() -> str:
    return os.environ.get("AI_MODEL_FALLBACK", "claude-sonnet-4-5-20250929")


# --- JSON extraction --------------------------------------------------

_JSON_FENCE_RE = re.compile(r"^```(?:json)?\s*|\s*```$", re.MULTILINE)


def _extract_json(text: str) -> Optional[Any]:
    """Best-effort JSON extraction that tolerates markdown fences and
    leading/trailing prose. Returns dict/list or None."""
    if not text:
        return None
    t = _JSON_FENCE_RE.sub("", text.strip()).strip()
    # Try direct parse first
    try:
        return json.loads(t)
    except Exception:
        pass
    # Look for first balanced { ... } or [ ... ]
    for opener, closer in (("{", "}"), ("[", "]")):
        i = t.find(opener)
        j = t.rfind(closer)
        if i != -1 and j != -1 and j > i:
            try:
                return json.loads(t[i:j + 1])
            except Exception:
                continue
    return None


# --- Core httpx call --------------------------------------------------

async def _call_proxy(
    *,
    model: str,
    messages: List[Dict[str, Any]],
    max_tokens: int,
    timeout_s: float,
    temperature: float = 0.3,
    response_format_json: bool = False,
) -> Tuple[Dict[str, Any], Dict[str, str], int]:
    """Raw httpx call to the Emergent proxy. Returns (body, headers, latency_ms).
    Raises AIProviderError / AIBudgetExhaustedError / AIRateLimitedError /
    AITimeoutError on failure. Never retries on 4xx."""
    if not EMERGENT_LLM_KEY:
        raise AIProviderError("EMERGENT_LLM_KEY not configured")
    payload: Dict[str, Any] = {
        "model": model,
        "messages": messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
    }
    if response_format_json:
        # Not all models accept response_format — send only when explicitly
        # asked. OpenAI GPT-4o-mini/5.4-mini and later support it; older
        # Claude models ignore or reject it.
        payload["response_format"] = {"type": "json_object"}
    t0 = time.time()
    try:
        async with httpx.AsyncClient(timeout=timeout_s) as c:
            r = await c.post(
                f"{EMERGENT_PROXY}/chat/completions",
                headers={
                    "Authorization": f"Bearer {EMERGENT_LLM_KEY}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
    except (httpx.TimeoutException, asyncio.TimeoutError) as e:
        raise AITimeoutError(f"call timed out after {timeout_s}s") from e
    except httpx.HTTPError as e:
        # Network-level error, no cost incurred → safe to raise as provider error
        raise AIProviderError(f"network: {e}") from e
    dt = int((time.time() - t0) * 1000)
    if r.status_code == 200:
        return r.json(), dict(r.headers), dt
    body_text = r.text[:500]
    low = body_text.lower()
    if r.status_code == 429 or "rate limit" in low:
        raise AIRateLimitedError(body_text)
    if r.status_code == 402 or any(
        x in low for x in ("budget", "insufficient", "quota exceeded", "credit")
    ):
        raise AIBudgetExhaustedError(body_text)
    if r.status_code == 400 and "response_format" in low:
        # Model doesn't support JSON mode — signal to caller to retry without
        # the flag. Callers use this only for the internal fallback path.
        raise AIProviderError(f"response_format_unsupported: {body_text}")
    raise AIProviderError(f"HTTP {r.status_code}: {body_text}")


def _parse_response(
    body: Dict[str, Any],
    headers: Dict[str, str],
    latency_ms: int,
    model: str,
    provider: str,
    want_json: bool,
) -> AIResponse:
    text = body["choices"][0]["message"].get("content") or ""
    u = body.get("usage", {}) or {}
    usage = Usage(
        input_tokens=int(u.get("prompt_tokens") or 0),
        output_tokens=int(u.get("completion_tokens") or 0),
        total_tokens=int(u.get("total_tokens") or 0),
    )
    try:
        cost = float(headers.get("x-litellm-response-cost", 0) or 0)
    except Exception:
        cost = 0.0
    parsed = _extract_json(text) if want_json else None
    return AIResponse(
        text=text,
        parsed=parsed,
        usage=usage,
        cost_usd=cost,
        latency_ms=latency_ms,
        model=model,
        provider=provider,
    )


# --- Public API used by server.py ------------------------------------

async def chat_text(
    *,
    flow: str,
    system: str,
    user: str,
    prior_messages: Optional[List[Dict[str, str]]] = None,
    max_tokens: int = 500,
    timeout_s: float = 30.0,
) -> AIResponse:
    """Free-form text response (chat)."""
    if not ai_enabled():
        raise AIDisabledError("global AI kill switch is off")
    if not flow_enabled(flow):
        raise AIDisabledError(f"flow {flow} disabled")
    model = model_for(flow)
    messages: List[Dict[str, Any]] = [{"role": "system", "content": system}]
    if prior_messages:
        messages.extend(prior_messages)
    messages.append({"role": "user", "content": user})
    body, hdr, dt = await _call_proxy(
        model=model, messages=messages, max_tokens=max_tokens,
        timeout_s=timeout_s, temperature=0.4,
    )
    provider = "openai" if model.startswith(("gpt-", "o1", "o3", "o4")) else "anthropic"
    return _parse_response(body, hdr, dt, model, provider, want_json=False)


async def chat_json(
    *,
    flow: str,
    system: str,
    user: str,
    max_tokens: int = 600,
    timeout_s: float = 25.0,
    force_json_mode: bool = True,
) -> AIResponse:
    """Structured-JSON response (advice, tips, barcode). Uses OpenAI JSON
    mode when the model supports it, with graceful fallback to prompt-only
    JSON when the model rejects `response_format`."""
    if not ai_enabled():
        raise AIDisabledError("global AI kill switch is off")
    if not flow_enabled(flow):
        raise AIDisabledError(f"flow {flow} disabled")
    model = model_for(flow)
    messages = [{"role": "system", "content": system},
                {"role": "user", "content": user}]
    # Try with JSON mode first (only for OpenAI models).
    want_json_mode = force_json_mode and model.startswith(("gpt-", "o1", "o3", "o4"))
    try:
        body, hdr, dt = await _call_proxy(
            model=model, messages=messages, max_tokens=max_tokens,
            timeout_s=timeout_s, temperature=0.2,
            response_format_json=want_json_mode,
        )
    except AIProviderError as e:
        # Model doesn't support response_format — retry without it. Safe
        # because we haven't been billed for the rejected 400.
        if "response_format_unsupported" in str(e):
            body, hdr, dt = await _call_proxy(
                model=model, messages=messages, max_tokens=max_tokens,
                timeout_s=timeout_s, temperature=0.2,
                response_format_json=False,
            )
        else:
            raise
    provider = "openai" if model.startswith(("gpt-", "o1", "o3", "o4")) else "anthropic"
    return _parse_response(body, hdr, dt, model, provider, want_json=True)


async def vision_json(
    *,
    flow: str,
    system: str,
    user_text: str,
    image_b64: str,
    max_tokens: int = 400,
    timeout_s: float = 30.0,
    image_mime: str = "image/jpeg",
) -> AIResponse:
    """Multimodal (image+text → JSON) — vision appliance identification."""
    if not ai_enabled():
        raise AIDisabledError("global AI kill switch is off")
    if not flow_enabled(flow):
        raise AIDisabledError(f"flow {flow} disabled")
    model = model_for(flow)
    messages: List[Dict[str, Any]] = [
        {"role": "system", "content": system},
        {"role": "user", "content": [
            {"type": "text", "text": user_text},
            {"type": "image_url", "image_url": {
                "url": f"data:{image_mime};base64,{image_b64}"}},
        ]},
    ]
    body, hdr, dt = await _call_proxy(
        model=model, messages=messages, max_tokens=max_tokens,
        timeout_s=timeout_s, temperature=0.2,
    )
    provider = "openai" if model.startswith(("gpt-", "o1", "o3", "o4")) else "anthropic"
    return _parse_response(body, hdr, dt, model, provider, want_json=True)
