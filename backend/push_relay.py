"""
HomeTPM 1.1 — FASE 5 · Emergent-managed push relay.

Thin async wrapper around the Emergent push integration (SuprSend
passthrough). Only the backend holds the API key; the frontend NEVER calls
`integrations.emergentagent.com` directly.

Mocking policy
--------------
Tests MUST NOT make real HTTP calls to the integrations endpoint. Two
mechanisms are provided:

    * Setting `EMERGENT_PUSH_KEY=placeholder` (the default in local
      development) causes every call to short-circuit with a canned
      "not_configured" result. No HTTP is attempted.

    * `install_test_sender(fn)` lets tests inject a sync/async callable
      that captures every send attempt. The callable may raise to
      simulate upstream failure.

Deployment
----------
The real `EMERGENT_PUSH_KEY` is injected at build time by the Emergent
deployer. We never mint, rotate, or expose it. The scheduler and the
`/api/register-push` endpoint call this module; both are wrapped in
try/except so a push outage never blocks the primary flow.

Data contract (upstream)
------------------------
    POST /api/v1/push/users/register
    body = {user_id, platform, device_token}
    headers = {"X-Push-Key": EMERGENT_PUSH_KEY, "Content-Type": "application/json"}

    POST /api/v1/push/trigger
    body = {recipients: [user_id, ...], data: {title, message, ...}, $idempotency_key?}
"""
from __future__ import annotations

import asyncio
import logging
import os
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Dict, List, Optional, Union

logger = logging.getLogger("hometpm.push_relay")

PUSH_BASE_URL = "https://integrations.emergentagent.com"
_REGISTER_PATH = "/api/v1/push/users/register"
_TRIGGER_PATH = "/api/v1/push/trigger"
_MAX_RECIPIENTS_PER_CALL = 100
_HTTP_TIMEOUT_SECONDS = 10.0


def _key() -> str:
    return (os.environ.get("EMERGENT_PUSH_KEY") or "").strip()


def _is_configured() -> bool:
    k = _key()
    return bool(k) and k.lower() != "placeholder"


# ---------------------------------------------------------------------------
# Test injection
# ---------------------------------------------------------------------------
# Signature: await fn(method, path, body) -> dict  (status_code is encoded as
# key `_status`; body is the parsed JSON). The sender MUST NEVER make real
# HTTP calls — tests use this hook to assert captured payloads.
_TestSender = Callable[[str, str, Dict[str, Any]], Union[Awaitable[Dict[str, Any]], Dict[str, Any]]]
_test_sender: Optional[_TestSender] = None


def install_test_sender(fn: Optional[_TestSender]) -> None:
    """Install (or clear with `None`) a test sender."""
    global _test_sender
    _test_sender = fn


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------
@dataclass
class RelayResult:
    """Outcome of a relay call. Never raises for upstream errors — callers
    inspect `status` to decide whether to retry or log a warning."""
    status: str  # "sent" | "skipped" | "mocked" | "not_configured" | "failed"
    http_status: Optional[int] = None
    error: Optional[str] = None
    body: Optional[Dict[str, Any]] = None


async def register_token(
    *,
    user_id: str,
    platform: str,
    device_token: str,
) -> RelayResult:
    """Register (or refresh) a native push token for `user_id`.

    Idempotent — calling it multiple times with the same token is safe
    (SuprSend upserts). On missing key / placeholder key, no HTTP is
    attempted and the call is marked `not_configured` so the frontend can
    still proceed without failing login.
    """
    if not user_id or not platform or not device_token:
        return RelayResult("skipped", error="missing_parameters")
    if platform not in {"ios", "android"}:
        return RelayResult("skipped", error="unsupported_platform")
    payload = {"user_id": user_id, "platform": platform, "device_token": device_token}
    return await _dispatch("POST", _REGISTER_PATH, payload)


async def send_push(
    *,
    recipients: List[str],
    data: Dict[str, Any],
    idempotency_key: Optional[str] = None,
) -> RelayResult:
    """Deliver a push notification via the Emergent relay.

    `data` MUST contain `title` and `message`; everything else is forwarded
    as-is (deeplink, action_url, badge, etc.).
    """
    if not recipients:
        return RelayResult("skipped", error="no_recipients")
    if len(recipients) > _MAX_RECIPIENTS_PER_CALL:
        return RelayResult("skipped", error="too_many_recipients")
    if not isinstance(data, dict) or "title" not in data or "message" not in data:
        return RelayResult("skipped", error="invalid_data")

    body: Dict[str, Any] = {"recipients": list(recipients), "data": dict(data)}
    if idempotency_key:
        body["$idempotency_key"] = str(idempotency_key)
    return await _dispatch("POST", _TRIGGER_PATH, body)


# ---------------------------------------------------------------------------
# Internal dispatcher — test sender overrides HTTP, otherwise httpx is used.
# ---------------------------------------------------------------------------
async def _dispatch(method: str, path: str, body: Dict[str, Any]) -> RelayResult:
    if _test_sender is not None:
        try:
            raw = _test_sender(method, path, body)
            if asyncio.iscoroutine(raw):
                raw = await raw
            if isinstance(raw, dict):
                status = int(raw.get("_status") or 200)
                return RelayResult(
                    "sent" if 200 <= status < 300 else "failed",
                    http_status=status,
                    body=raw,
                )
            return RelayResult("sent", http_status=200, body=None)
        except Exception as e:  # pragma: no cover — test harness contract
            return RelayResult("failed", error=f"test_sender_raised:{e!r}")

    if not _is_configured():
        return RelayResult("not_configured", error="EMERGENT_PUSH_KEY_placeholder")

    try:
        import httpx  # local import so tests don't need httpx when sender is injected
    except Exception:
        return RelayResult("failed", error="httpx_unavailable")

    headers = {
        "X-Push-Key": _key(),
        "Content-Type": "application/json",
    }
    url = PUSH_BASE_URL + path
    try:
        async with httpx.AsyncClient(timeout=_HTTP_TIMEOUT_SECONDS) as client:
            resp = await client.request(method, url, headers=headers, json=body)
        if 200 <= resp.status_code < 300:
            try:
                parsed = resp.json()
            except Exception:
                parsed = None
            return RelayResult("sent", http_status=resp.status_code, body=parsed)
        return RelayResult("failed", http_status=resp.status_code, error=resp.text[:200])
    except Exception as e:
        return RelayResult("failed", error=f"transport_error:{e!r}")
