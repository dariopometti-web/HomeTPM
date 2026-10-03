"""
HomeTPM 1.1 — FASE 5 · Notification Relevance Gate.

Pure logic module (no DB, no HTTP). Decides whether an Insight produced by
the Home Intelligence engine is worth interrupting the user with a push
notification, and provides the dedup identity + cooldown rules that the
delivery layer must honour.

Design rule (from PRD FASE 5):

    scheduled_evaluation ≠ AI call ≠ Insight ≠ push

An Insight persisted in `home_insights` is NEVER automatically pushed. The
delivery pipeline is a SEPARATE gate that applies additional policy on top:

    * Insight must be freshly created in this evaluation window.
    * Insight must not be dismissed / snoozed / expired at delivery time.
    * Insight must meet the minimum relevance threshold:
          - priority above `min_priority`
          - type in the "actionable" whitelist (not pure enrichment)
          - reason_code not in the "silent" blocklist (e.g. "no change —
            everything OK", "missing brand", "welcome").
    * Insight must not already have been notified recently.
    * Home must not already have been notified in the last window.

The policy returns a `NotificationDecision` with a `reason` field so we can
log and observe every reject (no silent drops).
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Iterable, Optional, Tuple

# ---------------------------------------------------------------------------
# Configuration — read-only snapshot per import. The scheduler reads env on
# each invocation (restart-free for feature flags), but the thresholds are
# cached per process to keep decisions deterministic within one run.
# ---------------------------------------------------------------------------

_PRIORITY_RANK: Dict[str, int] = {"low": 1, "medium": 2, "high": 3}

# Insight types that are user-facing and worth a push by default.
NOTIFIABLE_INSIGHT_TYPES = {
    "maintenance_question",
    "seasonal_preparation",
    "schedule_suggestion",
    "frequency_review",
    "home_observation",  # AI-generated; passes only if priority >= threshold
}

# Insight types we NEVER push for — these live inside the app only.
SILENT_INSIGHT_TYPES = {
    "missing_information",   # "I don't know the brand" — not interrupt-worthy
    "appliance_enrichment",  # "Add brand/model via AI Vision" — contextual
}

# Reason-codes we silence even if the type would normally be notifiable.
# This is where we filter "everything is fine" style observations the AI
# might emit and the deterministic welcome card.
SILENT_REASON_CODES = {
    "welcome_watching",             # Welcome insight is one-shot UI only.
    "appliance_missing_brand",      # Enrichment, not interruption-worthy.
    "all_good",                     # Reserved for AI "everything OK" output.
    "no_signal",                    # Reserved for AI "nothing noteworthy".
}


def _min_priority() -> str:
    val = (os.environ.get("NOTIFICATION_RELEVANCE_MIN_PRIORITY") or "medium").strip().lower()
    return val if val in _PRIORITY_RANK else "medium"


def _insight_cooldown_hours() -> int:
    try:
        return max(0, int(os.environ.get("NOTIFICATION_INSIGHT_COOLDOWN_HOURS") or 48))
    except Exception:
        return 48


def _home_cooldown_hours() -> int:
    try:
        return max(0, int(os.environ.get("NOTIFICATION_HOME_COOLDOWN_HOURS") or 4))
    except Exception:
        return 4


# ---------------------------------------------------------------------------
# Public API
# ---------------------------------------------------------------------------
@dataclass
class NotificationDecision:
    """Result of applying the relevance gate to a single Insight."""
    should_notify: bool
    reason: str
    priority: str = ""
    insight_identity: str = ""


def make_insight_identity(insight: Dict[str, Any]) -> str:
    """Stable notification-dedup identity for a persisted Insight.

    This is DELIVERY identity (not persistence identity): the goal is to
    guarantee we never send two pushes for the "same thing", even if the
    engine refreshes the Insight doc (updated body_vars, etc.) between
    scheduler passes.

    Format: `<home_id>|<type>|<appliance_id|->|<reason_code>` — identical
    to the engine's partial-unique index. Allows us to join against the
    `notification_events` collection cheaply.
    """
    hid = str(insight.get("home_id") or "")
    typ = str(insight.get("type") or "")
    appl = str(insight.get("appliance_id") or "-")
    reason = str(insight.get("reason_code") or "")
    return f"{hid}|{typ}|{appl}|{reason}"


def evaluate_insight(
    insight: Dict[str, Any],
    *,
    now: datetime,
    last_insight_notification_at: Optional[datetime] = None,
    last_home_notification_at: Optional[datetime] = None,
    is_newly_created: bool = True,
) -> NotificationDecision:
    """Apply the relevance gate.

    Args:
        insight: the persisted Insight document (post `_persist_insight_drafts`).
        now: current UTC datetime.
        last_insight_notification_at: when (if ever) we previously notified for
            the SAME `insight_identity`. None → never notified.
        last_home_notification_at: when (if ever) we previously notified for ANY
            insight in this home. None → first push ever for this home.
        is_newly_created: True iff the Insight was CREATED in the current
            evaluation window (i.e. not merely refreshed/updated). Refreshed
            insights never trigger a push on their own.

    Returns:
        NotificationDecision — if `should_notify=False` the reason explains
        exactly which gate rejected the Insight so the scheduler can log it.
    """
    if not isinstance(insight, dict):
        return NotificationDecision(False, "invalid_insight")

    identity = make_insight_identity(insight)
    typ = str(insight.get("type") or "")
    reason_code = str(insight.get("reason_code") or "")
    priority = str(insight.get("priority") or "low").lower()
    state = str(insight.get("state") or "")

    # 1. Only ACTIVE insights are deliverable. Dismissed/snoozed/expired/
    #    answered insights have already been handled by the user — never
    #    poke them again.
    if state != "active":
        return NotificationDecision(False, "state_not_active", priority, identity)

    # 2. Must be newly created in this evaluation window. A refreshed
    #    Insight (e.g. body_vars updated) does NOT re-trigger a push.
    if not is_newly_created:
        return NotificationDecision(False, "insight_refresh_not_create", priority, identity)

    # 3. Type whitelist / blocklist.
    if typ in SILENT_INSIGHT_TYPES:
        return NotificationDecision(False, "silent_type", priority, identity)
    if typ not in NOTIFIABLE_INSIGHT_TYPES:
        return NotificationDecision(False, "unknown_type", priority, identity)

    # 4. Silent reason-codes.
    if reason_code in SILENT_REASON_CODES:
        return NotificationDecision(False, "silent_reason_code", priority, identity)

    # 5. Priority threshold.
    min_p = _min_priority()
    if _PRIORITY_RANK.get(priority, 0) < _PRIORITY_RANK.get(min_p, 2):
        return NotificationDecision(False, "below_priority_threshold", priority, identity)

    # 6. Per-insight-identity cooldown.
    icd_h = _insight_cooldown_hours()
    if (
        last_insight_notification_at is not None
        and icd_h > 0
        and (now - _ensure_utc(last_insight_notification_at)) < timedelta(hours=icd_h)
    ):
        return NotificationDecision(False, "insight_cooldown_active", priority, identity)

    # 7. Per-home burst cooldown. Avoids waking the user up with 3 pushes
    #    in a row if one evaluation produces several new insights. Keep
    #    the HIGHEST priority one and defer the rest to the next window.
    hcd_h = _home_cooldown_hours()
    if (
        last_home_notification_at is not None
        and hcd_h > 0
        and priority != "high"
        and (now - _ensure_utc(last_home_notification_at)) < timedelta(hours=hcd_h)
    ):
        return NotificationDecision(False, "home_cooldown_active", priority, identity)

    return NotificationDecision(True, "ok", priority, identity)


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def rank_pushable(
    decisions: Iterable[Tuple[Dict[str, Any], NotificationDecision]],
) -> list:
    """Return decisions ordered high → low priority then by created_at."""
    def sort_key(item):
        insight, dec = item
        rank = _PRIORITY_RANK.get(dec.priority, 0)
        created = _ensure_utc(insight.get("created_at") or datetime.now(timezone.utc)).timestamp()
        return (-rank, -created)
    pushable = [(i, d) for (i, d) in decisions if d.should_notify]
    pushable.sort(key=sort_key)
    return pushable


# ---------------------------------------------------------------------------
# Deep link construction
# ---------------------------------------------------------------------------
def build_deep_link(insight: Dict[str, Any]) -> str:
    """Construct an in-app deep link that opens the correct Insight sheet.

    The frontend router handles:
        /intelligence/insight/<id>    → opens Home Intelligence section with
                                         the matching Insight sheet expanded.
        /appliance/<appl>              → when appliance_enrichment-style action
                                         is involved. In practice we always
                                         route through /intelligence/insight/
                                         so the Insight context is preserved
                                         (and the sheet can route onward).
    """
    iid = str(insight.get("id") or "")
    if not iid:
        return "/intelligence"
    return f"/intelligence/insight/{iid}"
