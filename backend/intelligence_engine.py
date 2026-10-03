"""
HomeTPM 1.1 — Home Intelligence engine (Phase 2, Oct 2026).

Deterministic-first architecture:

    HOME SIGNALS
         │
         ▼
    DETERMINISTIC CANDIDATES  (zero-cost rules below)
         │
         ▼
    CHANGE DETECTION  (home_fingerprint; no-change → return cached insights)
         │
         ▼
    AI REASONING (optional, Premium-only, capped)
         │
         ▼
    STRUCTURED INSIGHT  (validated JSON schema, safely discarded if invalid)
         │
         ▼
    PERSIST (home_insights collection, dedup via partial unique index)

Guardrails (centralised, server-side configurable):

    MAX_AI_INSIGHTS_PER_HOME_PER_DAY = 1
    MIN_HOURS_BETWEEN_AI_EVALUATIONS = 20
    MAX_CANDIDATES_PER_AI_CALL = 5

These are CAPS. If the home fingerprint hasn't changed since the last
evaluation, ZERO AI calls are made regardless of elapsed time.

Insight model is intentionally small and backward-compatible: adding
fields to this module does not require any migration. The partial unique
index on `(home_id, type, appliance_id, reason_code, state in {active,
snoozed})` prevents duplicates even under concurrent evaluation.

Tenant isolation: every function in this module takes `home_id` and
`user_id` and NEVER crosses them. Rules receive a minimal context — no
PII, no email, no raw lat/lon beyond the season/weather bucket.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Literal, Optional, Set, Tuple

# ---------------------------------------------------------------------------
# Configuration — SERVER-SIDE CENTRALISED CAPS
# ---------------------------------------------------------------------------
# All AI-budget guardrails live here so they can be adjusted operationally
# without touching call sites. Values are HARD caps enforced in the engine
# entry point. "1/day" is a ceiling, not a frequency: with a stable
# fingerprint the engine makes ZERO AI calls regardless of elapsed time.
INTELLIGENCE_CONFIG: Dict[str, Any] = {
    "enabled": True,                              # kill switch
    "max_ai_insights_per_home_per_day": 1,
    "min_hours_between_ai_evaluations": 20,
    "max_candidates_per_ai_call": 5,
    "max_active_insights_per_home": 12,           # hard cap to keep UI readable
    "insight_default_cooldown_days": 14,
    "insight_dismissed_cooldown_days": 60,
    "fingerprint_version": "v1",                  # bump to force re-eval on deploy
}


# ---------------------------------------------------------------------------
# Enums + data classes
# ---------------------------------------------------------------------------
InsightType = Literal[
    "maintenance_question",     # "Have you cleaned the AC filters?"
    "missing_information",      # "I don't know the brand of your washer"
    "seasonal_preparation",     # "Summer starts — AC maintenance window opens"
    "schedule_suggestion",      # "Postponed 3 times — propose a different cadence"
    "frequency_review",         # "You often clean X — want to schedule it as routine?"
    "appliance_enrichment",     # "Add brand/model via AI Vision"
    "home_observation",         # Generic AI-generated observation (Premium only)
]
InsightPriority = Literal["low", "medium", "high"]
InsightState = Literal["active", "answered", "dismissed", "snoozed", "expired"]
InsightSource = Literal["rule", "ai"]


@dataclass
class InsightDraft:
    """A deterministic candidate OR an AI-produced insight before persistence.

    Dedup identity is `(home_id, type, appliance_id, reason_code)` — same
    identity + state in {active, snoozed} → refresh, not duplicate.
    """
    type: str
    reason_code: str
    priority: InsightPriority = "medium"
    title_key: str = ""                           # i18n key for the headline
    body_key: str = ""                            # i18n key for the body
    body_vars: Dict[str, Any] = field(default_factory=dict)
    source: InsightSource = "rule"
    room_id: Optional[str] = None
    appliance_id: Optional[str] = None
    task_id: Optional[str] = None
    suggestion_id: Optional[str] = None
    recommended_action: Optional[Dict[str, Any]] = None
    context_snapshot: Optional[Dict[str, Any]] = None
    cooldown_days: int = 14
    expires_days: Optional[int] = None            # None → no expiry


@dataclass
class InsightContext:
    """Minimal snapshot handed to rules — zero PII, no cross-tenant data."""
    now: datetime
    home_id: str
    user_id: str
    is_premium: bool
    season: str                                   # winter / spring / summer / autumn
    weather_bucket: str                           # mild / hot / cold / humid / aqi_bad / unknown
    appliances: List[Dict[str, Any]]              # id, category_key, brand?, model?, room_id?
    rooms: List[Dict[str, Any]]
    tasks: List[Dict[str, Any]]                   # includes next_due, postpone_count
    recent_answered_insights: List[Dict[str, Any]]
    adults_count: Optional[int] = None
    children_count: Optional[int] = None
    children_age_bands: List[str] = field(default_factory=list)
    pets_count: int = 0
    daily_pace: str = "steady"


# ---------------------------------------------------------------------------
# Deterministic rules registry
# ---------------------------------------------------------------------------
_INSIGHT_RULES: List[Callable[[InsightContext], List[InsightDraft]]] = []


def _insight_rule(fn):
    _INSIGHT_RULES.append(fn)
    return fn


# ---- Rules ----------------------------------------------------------------

@_insight_rule
def rule_appliance_missing_brand(ctx: InsightContext) -> List[InsightDraft]:
    """Progressive knowledge — offer to enrich appliances that are still generic.

    One insight per home (not per appliance) to avoid noise. The copy picks
    the appliance with the oldest `created_at` to encourage completing the
    oldest unknowns first.
    """
    missing = [a for a in ctx.appliances if not (a.get("brand") or "").strip()]
    if not missing:
        return []
    # Sort by created_at (string ISO or datetime, missing → oldest)
    missing.sort(key=lambda a: a.get("created_at") or "")
    target = missing[0]
    return [InsightDraft(
        type="appliance_enrichment",
        reason_code="appliance_missing_brand",
        priority="low",
        title_key="home_intelligence.insight.appliance_missing_brand.title",
        body_key="home_intelligence.insight.appliance_missing_brand.body",
        body_vars={"category": target.get("category_key", "appliance")},
        appliance_id=target.get("id"),
        recommended_action={"type": "ai_vision_enrichment", "appliance_id": target.get("id")},
        context_snapshot={"total_missing": len(missing)},
        cooldown_days=21,
    )]


@_insight_rule
def rule_season_start_ac(ctx: InsightContext) -> List[InsightDraft]:
    """At the beginning of warm season, ask about AC maintenance baseline."""
    if ctx.season not in ("spring", "summer"):
        return []
    acs = [a for a in ctx.appliances if (a.get("category_key") or "") in ("ac", "air_conditioner")]
    if not acs:
        return []
    # Only trigger when we lack a recent maintenance signal: no task_last_completed_at
    # within 180 days for an AC maintenance task.
    cutoff = ctx.now - timedelta(days=180)
    def has_recent_maint(appliance_id: str) -> bool:
        for t in ctx.tasks:
            if t.get("appliance_id") != appliance_id:
                continue
            if (t.get("category_key") or "") not in ("ac_maintenance", "ac_filter"):
                last = t.get("last_completed_at") or t.get("baseline_last_maintenance_at")
                if last and _parse_dt(last) >= cutoff:
                    return True
        return False
    target = next((a for a in acs if not has_recent_maint(a["id"])), None)
    if not target:
        return []
    return [InsightDraft(
        type="maintenance_question",
        reason_code="ac_season_start_no_baseline",
        priority="medium",
        title_key="home_intelligence.insight.ac_season_start.title",
        body_key="home_intelligence.insight.ac_season_start.body",
        appliance_id=target.get("id"),
        recommended_action={
            "type": "ask_user",
            "options": ["yes", "no", "dont_remember", "later"],
        },
        context_snapshot={"season": ctx.season},
        cooldown_days=90,
    )]


@_insight_rule
def rule_task_postponed_often(ctx: InsightContext) -> List[InsightDraft]:
    """When a task is postponed >= 3 times, propose reviewing its frequency."""
    out: List[InsightDraft] = []
    for t in ctx.tasks:
        if int(t.get("postpone_count") or 0) < 3:
            continue
        out.append(InsightDraft(
            type="frequency_review",
            reason_code="task_postponed_often",
            priority="medium",
            title_key="home_intelligence.insight.frequency_review.title",
            body_key="home_intelligence.insight.frequency_review.body",
            body_vars={"task_name": t.get("name", "")},
            task_id=t.get("id"),
            appliance_id=t.get("appliance_id"),
            recommended_action={"type": "propose_frequency_change", "task_id": t.get("id")},
            context_snapshot={"postpone_count": t.get("postpone_count")},
            cooldown_days=30,
        ))
        if len(out) >= 2:
            break   # at most 2 of this kind at once
    return out


@_insight_rule
def rule_bad_air_action(ctx: InsightContext) -> List[InsightDraft]:
    """When AQI is poor, surface a short actionable observation."""
    if ctx.weather_bucket != "aqi_bad":
        return []
    return [InsightDraft(
        type="home_observation",
        reason_code="bad_air_quality",
        priority="medium",
        title_key="home_intelligence.insight.bad_air.title",
        body_key="home_intelligence.insight.bad_air.body",
        context_snapshot={"weather_bucket": ctx.weather_bucket},
        cooldown_days=2,  # short cooldown; air quality changes fast
    )]


@_insight_rule
def rule_welcome_after_onboarding(ctx: InsightContext) -> List[InsightDraft]:
    """First-run gentle welcome when the home has <= 1 task completion."""
    completed = sum(1 for t in ctx.tasks if t.get("last_completed_at"))
    if completed > 1:
        return []
    if not ctx.appliances:
        return []
    return [InsightDraft(
        type="home_observation",
        reason_code="welcome_watching",
        priority="low",
        title_key="home_intelligence.insight.welcome.title",
        body_key="home_intelligence.insight.welcome.body",
        body_vars={"appliance_count": len(ctx.appliances)},
        cooldown_days=30,
        expires_days=14,
    )]


# ---------------------------------------------------------------------------
# Fingerprint / change detection
# ---------------------------------------------------------------------------
def home_fingerprint(ctx: InsightContext) -> str:
    """Deterministic hash — stable fingerprint = NO AI call.

    We include signals that reasonably warrant re-evaluation when they
    change. Excluded: anything irrelevant to insights (names, cosmetic
    fields) because they'd cause spurious invalidations.
    """
    def _appliance_sig(a: Dict[str, Any]) -> str:
        return f"{a.get('id','')}|{a.get('category_key','')}|{bool(a.get('brand'))}|{bool(a.get('model'))}"

    def _task_sig(t: Dict[str, Any]) -> str:
        nd = t.get("next_due") or ""
        lc = t.get("last_completed_at") or ""
        pc = t.get("postpone_count") or 0
        return f"{t.get('id','')}|{str(nd)[:10]}|{str(lc)[:10]}|{pc}"

    payload = {
        "v": INTELLIGENCE_CONFIG["fingerprint_version"],
        "appliances": sorted(_appliance_sig(a) for a in ctx.appliances),
        "tasks": sorted(_task_sig(t) for t in ctx.tasks),
        "season": ctx.season,
        "weather_bucket": ctx.weather_bucket,
        "answered_count": len(ctx.recent_answered_insights),
        "pets_count": ctx.pets_count,
        "children_bands": sorted(ctx.children_age_bands),
    }
    return hashlib.sha1(json.dumps(payload, sort_keys=True).encode()).hexdigest()


# ---------------------------------------------------------------------------
# AI structured output validation
# ---------------------------------------------------------------------------
AI_OUTPUT_ALLOWED_ACTIONS = {"ask_user", "propose_frequency_change", "ai_vision_enrichment", "info_only"}
AI_OUTPUT_ALLOWED_TYPES = {
    "maintenance_question", "missing_information", "seasonal_preparation",
    "schedule_suggestion", "frequency_review", "appliance_enrichment", "home_observation",
}
AI_OUTPUT_ALLOWED_PRIORITIES = {"low", "medium", "high"}


def validate_ai_insight_payload(payload: Any) -> Optional[Dict[str, Any]]:
    """Validate a single AI-produced insight. Returns the normalised dict or None.

    An invalid payload MUST be discarded silently — never persisted, never
    mutated into something half-structured. The engine falls back to the
    deterministic candidates it already has.
    """
    if not isinstance(payload, dict):
        return None
    try:
        ptype = str(payload.get("type") or "").strip()
        if ptype not in AI_OUTPUT_ALLOWED_TYPES:
            return None
        reason = str(payload.get("reason_code") or "").strip()
        if not reason or len(reason) > 80:
            return None
        priority = str(payload.get("priority") or "medium").strip()
        if priority not in AI_OUTPUT_ALLOWED_PRIORITIES:
            priority = "medium"
        title = str(payload.get("title") or "").strip()
        body = str(payload.get("body") or "").strip()
        if not title or len(title) > 160 or not body or len(body) > 400:
            return None
        action = payload.get("action") or {}
        if not isinstance(action, dict):
            return None
        if action.get("type") and action["type"] not in AI_OUTPUT_ALLOWED_ACTIONS:
            return None
        return {
            "type": ptype,
            "reason_code": reason,
            "priority": priority,
            "title": title,
            "body": body,
            "action": action,
            "appliance_id": payload.get("appliance_id"),
            "room_id": payload.get("room_id"),
        }
    except Exception:
        return None


# ---------------------------------------------------------------------------
# Candidate generation entry point (deterministic — ZERO AI calls)
# ---------------------------------------------------------------------------
def generate_candidates(ctx: InsightContext) -> List[InsightDraft]:
    """Run every registered rule in a safe isolation. Rule crashes don't fail the batch."""
    out: List[InsightDraft] = []
    for rule in _INSIGHT_RULES:
        try:
            drafts = rule(ctx) or []
            out.extend(drafts)
        except Exception:
            # Rule failures are swallowed to keep the engine resilient.
            continue
    # Priority-sorted (high > medium > low) + stable
    rank = {"high": 0, "medium": 1, "low": 2}
    out.sort(key=lambda d: (rank.get(d.priority, 3), d.type, d.reason_code))
    # Hard cap on active insights per home to keep UI readable.
    return out[: INTELLIGENCE_CONFIG["max_active_insights_per_home"]]


def dedup_identity(home_id: str, draft: InsightDraft) -> str:
    """Stable identity used by the Mongo partial unique index."""
    return hashlib.sha1(
        f"{home_id}|{draft.type}|{draft.appliance_id or ''}|{draft.reason_code}".encode()
    ).hexdigest()


def should_call_ai(
    *,
    is_premium: bool,
    last_ai_eval_at: Optional[datetime],
    last_fingerprint: Optional[str],
    current_fingerprint: str,
    ai_calls_today: int,
    now: datetime,
) -> Tuple[bool, str]:
    """Return (allowed, reason).

    Order matters: cheapest/safest short-circuits first.
    """
    if not INTELLIGENCE_CONFIG.get("enabled"):
        return False, "kill_switch"
    if not is_premium:
        return False, "not_premium"
    if last_fingerprint == current_fingerprint:
        return False, "no_change"
    if ai_calls_today >= INTELLIGENCE_CONFIG["max_ai_insights_per_home_per_day"]:
        return False, "daily_cap"
    if last_ai_eval_at:
        delta = now - last_ai_eval_at
        if delta < timedelta(hours=INTELLIGENCE_CONFIG["min_hours_between_ai_evaluations"]):
            return False, "cooldown"
    return True, "allowed"


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------
def _parse_dt(v: Any) -> datetime:
    if isinstance(v, datetime):
        return v if v.tzinfo else v.replace(tzinfo=timezone.utc)
    try:
        return datetime.fromisoformat(str(v).replace("Z", "+00:00"))
    except Exception:
        return datetime(1970, 1, 1, tzinfo=timezone.utc)


def rule_keys() -> List[str]:
    return [r.__name__ for r in _INSIGHT_RULES]


def rule_count() -> int:
    return len(_INSIGHT_RULES)
