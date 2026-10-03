"""
HomeTPM 1.1 — FASE 5 · Proactive Home Intelligence scheduler.

Pure orchestration logic for background re-evaluation of Home Intelligence
without any user interaction. The actual pipeline (deterministic rules →
fingerprint → AI gate → persist) is the same Intelligence Engine used by
the `/intelligence/insights/refresh` endpoint; this module ONLY provides:

    * Due-home selection (deterministic time-based query)
    * Atomic lock acquisition / release for concurrency safety
    * Structured observability events (log_event) with the 11 outcomes
      mandated by the PRD

Design rules
------------
    scheduled_evaluation ≠ AI call ≠ Insight ≠ push

    * A due home may be re-evaluated without triggering any AI call
      (fingerprint stable → `fingerprint_unchanged`).
    * An evaluation may produce zero new insights (`no_candidates`).
    * A new insight may be persisted without producing a push
      (relevance gate rejects — see `notification_gate.py`).
    * A push failure must NEVER roll back an Insight.

Concurrency / Idempotency
-------------------------
Two scheduler invocations racing on the same home MUST NOT:
    * run the pipeline twice
    * consume two AI slots
    * generate two notifications

We use an atomic Mongo `find_one_and_update` on `intelligence_state` with
a `scheduler_lock` subdocument. The lock has:

    { token: <uuid>, acquired_at: <utc>, expires_at: <utc> }

A worker claims the lock iff the existing lock is missing, expired, or
belongs to it (same token on retry). The `expires_at` acts as a safety
TTL: a crashed worker releases the lock within `SCHEDULER_LOCK_TTL_SECONDS`.
"""
from __future__ import annotations

import asyncio
import logging
import os
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple

logger = logging.getLogger("hometpm.proactive")


# ---------------------------------------------------------------------------
# Observability — the 11 event names required by PRD FASE 5.
# ---------------------------------------------------------------------------
# We expose them as a frozenset so the test suite can enforce exact string
# matches (typos become test failures, not silent logger misroutes).
PROACTIVE_EVENTS = frozenset({
    "scheduled_evaluation",
    "deterministic_only",
    "fingerprint_unchanged",
    "no_candidates",
    "no_ai_opportunity",
    "ai_gated",
    "ai_called",
    "insight_created",
    "notification_gated",
    "notification_sent",
    "notification_failed",
})


# ---------------------------------------------------------------------------
# Configuration (env-driven; cheap to read each call so operators can tune
# without restarting the backend).
# ---------------------------------------------------------------------------
def is_scheduler_enabled() -> bool:
    """Returns False iff `PROACTIVE_SCHEDULER_ENABLED=0` or kill-switch set.
    Independent from `INTELLIGENCE_CONFIG['enabled']` so operators can pause
    background execution while leaving the UI pipeline live."""
    v = (os.environ.get("PROACTIVE_SCHEDULER_ENABLED") or "1").strip().lower()
    return v not in {"0", "false", "no", "off"}


def evaluation_interval() -> timedelta:
    try:
        hours = int(os.environ.get("SCHEDULER_EVALUATION_INTERVAL_HOURS") or 12)
    except Exception:
        hours = 12
    return timedelta(hours=max(1, hours))


def lock_ttl() -> timedelta:
    try:
        seconds = int(os.environ.get("SCHEDULER_LOCK_TTL_SECONDS") or 180)
    except Exception:
        seconds = 180
    return timedelta(seconds=max(30, seconds))


def batch_max_homes() -> int:
    try:
        return max(1, int(os.environ.get("SCHEDULER_BATCH_MAX_HOMES") or 25))
    except Exception:
        return 25


# ---------------------------------------------------------------------------
# Due-home selection
# ---------------------------------------------------------------------------
async def select_due_homes(
    raw_db: Any,
    *,
    now: datetime,
    limit: int,
    interval: Optional[timedelta] = None,
) -> List[Dict[str, Any]]:
    """Return up to `limit` homes that are DUE for a scheduler-triggered
    evaluation.

    Due criteria (OR):
        * The home has NEVER been evaluated by the scheduler
          (`intelligence_state` has no `last_scheduled_eval_at`).
        * `last_scheduled_eval_at <= now - interval`.

    We ALWAYS use strict temporal comparison (never "evaluated recently =
    due"). Homes locked by another worker are filtered out at the claim
    step, NOT here, so the batch does not shrink artificially.

    Returns a list of `{home_id, account_id}` dicts. We pair each home with
    an owner account_id (looked up in `home_memberships` — the owner is the
    first membership row, which maps to the user who created the home).
    """
    if interval is None:
        interval = evaluation_interval()
    cutoff = now - interval
    # 1. All intelligence_state docs that are either stale or missing the
    #    scheduler timestamp. We also include never-evaluated homes via a
    #    secondary pass to catch homes that have NO state doc at all.
    due_ids: List[str] = []
    seen: set = set()

    # Stale or never-scheduled homes already represented in intelligence_state.
    async for s in raw_db.intelligence_state.find(
        {
            "$or": [
                {"last_scheduled_eval_at": {"$exists": False}},
                {"last_scheduled_eval_at": None},
                {"last_scheduled_eval_at": {"$lte": cutoff}},
            ]
        },
        {"_id": 0, "home_id": 1},
    ).sort("last_scheduled_eval_at", 1).limit(limit * 2):
        hid = s.get("home_id")
        if hid and hid not in seen:
            seen.add(hid)
            due_ids.append(hid)

    # Fallback — homes that have never created an intelligence_state doc yet.
    if len(due_ids) < limit:
        remaining = limit - len(due_ids)
        async for h in raw_db.homes.find({}, {"_id": 0, "id": 1}).limit(remaining * 3):
            hid = h.get("id")
            if not hid or hid in seen:
                continue
            # Only include if there is actually no state doc (quick check).
            exists = await raw_db.intelligence_state.find_one(
                {"home_id": hid}, {"_id": 1}
            )
            if exists is None:
                seen.add(hid)
                due_ids.append(hid)
                if len(due_ids) >= limit:
                    break

    # Resolve owner account_id for each home_id via home_memberships.
    out: List[Dict[str, Any]] = []
    for hid in due_ids[:limit]:
        m = await raw_db.home_memberships.find_one(
            {"home_id": hid}, {"_id": 0, "account_id": 1}, sort=[("created_at", 1)]
        )
        acc_id = (m or {}).get("account_id")
        if not acc_id:
            # No membership — skip. (A home with no members cannot receive
            # notifications anyway. Observability can still log this at the
            # caller level if desired.)
            continue
        out.append({"home_id": hid, "account_id": acc_id})
    return out


# ---------------------------------------------------------------------------
# Atomic lock
# ---------------------------------------------------------------------------
@dataclass
class LockToken:
    home_id: str
    token: str
    acquired_at: datetime
    expires_at: datetime


async def claim_home(
    raw_db: Any,
    *,
    home_id: str,
    now: datetime,
    ttl: Optional[timedelta] = None,
) -> Optional[LockToken]:
    """Atomically acquire the scheduler lock for `home_id`. Returns the
    LockToken on success, None if another worker currently holds it.

    Implementation (race-safe when a unique index exists on
    `intelligence_state.home_id`):

        1. Attempt `find_one_and_update` with upsert=True and a filter
           that only matches docs with NO active lock. On the "no doc yet"
           path this will:
             a. Try to insert (because filter has no match) — succeeds for
                exactly ONE caller; others get DuplicateKeyError.
             b. On success, return the doc containing OUR token.
        2. Retry callers (those who hit DuplicateKey) re-run without
           upsert; they will find either an active lock → return None,
           or an expired lock → claim it.

    Without the unique index this function is NOT race-safe. The index is
    created at startup in `on_startup`.
    """
    if ttl is None:
        ttl = lock_ttl()
    token = uuid.uuid4().hex
    expires = now + ttl
    set_body = {
        "scheduler_lock": {
            "token": token,
            "acquired_at": now,
            "expires_at": expires,
        }
    }
    filt = {
        "home_id": home_id,
        "$or": [
            {"scheduler_lock": {"$exists": False}},
            {"scheduler_lock": None},
            {"scheduler_lock.expires_at": {"$lte": now}},
        ],
    }
    # 1) First pass with upsert=True — handles the "no doc yet" case.
    try:
        res = await raw_db.intelligence_state.find_one_and_update(
            filt,
            {"$set": set_body, "$setOnInsert": {"home_id": home_id, "created_at": now}},
            upsert=True, return_document=True,
        )
        if res and (res.get("scheduler_lock") or {}).get("token") == token:
            return LockToken(home_id=home_id, token=token, acquired_at=now, expires_at=expires)
    except Exception as e:
        err_s = str(e).lower()
        if "duplicate key" not in err_s and "e11000" not in err_s:
            logger.warning("claim_home %s: unexpected error %r", home_id, e)
            return None
        # fall through to the second pass

    # 2) Second pass — doc already exists. Only match if NO active lock.
    try:
        res = await raw_db.intelligence_state.find_one_and_update(
            filt, {"$set": set_body}, return_document=True,
        )
        if not res:
            return None
        sl = res.get("scheduler_lock") or {}
        if sl.get("token") != token:
            return None
        return LockToken(home_id=home_id, token=token, acquired_at=now, expires_at=expires)
    except Exception as e:
        logger.warning("claim_home %s: second-pass error %r", home_id, e)
        return None


async def release_home(
    raw_db: Any,
    *,
    lock: LockToken,
) -> bool:
    """Release the lock iff we still own it (same token). Returns True on
    successful release. Called in a `finally` by the scheduler loop."""
    try:
        res = await raw_db.intelligence_state.update_one(
            {"home_id": lock.home_id, "scheduler_lock.token": lock.token},
            {"$set": {"scheduler_lock": None}},
        )
        return (res.modified_count or 0) > 0
    except Exception as e:
        logger.warning("release_home %s: unexpected error %r", lock.home_id, e)
        return False


# ---------------------------------------------------------------------------
# Structured logging
# ---------------------------------------------------------------------------
def log_event(
    event: str,
    *,
    home_id: str,
    account_id: Optional[str] = None,
    outcome: Optional[str] = None,
    insight_id: Optional[str] = None,
    reason: Optional[str] = None,
    extras: Optional[Dict[str, Any]] = None,
) -> None:
    """Emit a compact structured log line for one of the 11 PRD events.

    We stay out of DB storage for routine events (`scheduled_evaluation`,
    `fingerprint_unchanged`, `no_candidates`): persisting every evaluation
    would create thousands of noise rows. The high-value events
    (`ai_called`, `insight_created`, `notification_sent`, `notification_failed`)
    are already captured in the existing `ai_usage_events` and
    `notification_events` collections written by their respective handlers.
    """
    if event not in PROACTIVE_EVENTS:
        logger.warning("proactive log_event: unknown event %s", event)
    rec: Dict[str, Any] = {"event": event, "home_id": home_id}
    if account_id:
        rec["account_id"] = account_id
    if outcome:
        rec["outcome"] = outcome
    if insight_id:
        rec["insight_id"] = insight_id
    if reason:
        rec["reason"] = reason
    if extras:
        # Shallow allowed-only subset — we NEVER log raw prompts or PII.
        for k, v in extras.items():
            if k in {"candidates", "ai_calls_today", "fingerprint", "scheduled_count"}:
                rec[k] = v
    logger.info("[proactive] %s", rec)


# ---------------------------------------------------------------------------
# Notification events — persistence layer for push dedup/cooldown lookup.
# ---------------------------------------------------------------------------
# Collection schema (idempotent — no migration required):
#
#   notification_events {
#     id:                 uuid                       # primary key
#     home_id:            str
#     account_id:         str                        # owner at push time
#     insight_id:         str                        # home_insights.id
#     insight_identity:   str                        # notification_gate dedup key
#     status:             "sent" | "failed" | "gated"
#     reason:             str                        # gate_reason or error
#     priority:            "low" | "medium" | "high"
#     deeplink:           str
#     http_status:        int | null
#     provider_run_id:    str | null                 # SuprSend idempotency key
#     created_at:         datetime
#   }
#
# Indexes:
#   (home_id, created_at desc)         — home_cooldown lookup
#   (insight_identity, created_at desc) — insight_cooldown lookup
#   (home_id, insight_id, status)       — dedup
#
async def ensure_notification_indexes(raw_db: Any) -> None:
    """Idempotent — safe to call every startup."""
    try:
        await raw_db.notification_events.create_index(
            [("home_id", 1), ("created_at", -1)], name="ne_home_created_idx"
        )
        await raw_db.notification_events.create_index(
            [("insight_identity", 1), ("created_at", -1)],
            name="ne_identity_created_idx",
        )
        await raw_db.notification_events.create_index(
            [("home_id", 1), ("insight_id", 1), ("status", 1)],
            name="ne_home_insight_status_idx",
        )
    except Exception as e:
        logger.warning("ensure_notification_indexes: %r", e)


async def last_notification_at(
    raw_db: Any,
    *,
    home_id: str,
    insight_identity: Optional[str] = None,
) -> Optional[datetime]:
    """Return the latest successful `sent` timestamp.

    If `insight_identity` is None → consider ANY notification for the home
    (home cooldown). If provided → only match that identity (insight
    cooldown). Only `status == "sent"` entries count; gated/failed events
    do not consume cooldown."""
    filt: Dict[str, Any] = {"home_id": home_id, "status": "sent"}
    if insight_identity:
        filt["insight_identity"] = insight_identity
    doc = await raw_db.notification_events.find_one(
        filt, {"_id": 0, "created_at": 1}, sort=[("created_at", -1)]
    )
    if doc:
        ts = doc.get("created_at")
        if isinstance(ts, datetime):
            if ts.tzinfo is None:
                return ts.replace(tzinfo=timezone.utc)
            return ts
    return None


async def record_notification_event(
    raw_db: Any,
    *,
    home_id: str,
    account_id: str,
    insight_id: str,
    insight_identity: str,
    status: str,
    reason: str,
    priority: str,
    deeplink: str,
    http_status: Optional[int] = None,
    provider_run_id: Optional[str] = None,
    now: Optional[datetime] = None,
) -> None:
    """Append-only persistence of one notification outcome."""
    now = now or datetime.now(timezone.utc)
    doc = {
        "id": uuid.uuid4().hex,
        "home_id": home_id,
        "account_id": account_id,
        "insight_id": insight_id,
        "insight_identity": insight_identity,
        "status": status,
        "reason": reason,
        "priority": priority,
        "deeplink": deeplink,
        "http_status": http_status,
        "provider_run_id": provider_run_id,
        "created_at": now,
    }
    try:
        await raw_db.notification_events.insert_one(doc)
    except Exception as e:
        logger.warning("record_notification_event: %r", e)


# ---------------------------------------------------------------------------
# Mark a scheduled evaluation as DONE
# ---------------------------------------------------------------------------
async def mark_scheduled_eval_complete(
    raw_db: Any,
    *,
    home_id: str,
    now: datetime,
    outcome: str,
) -> None:
    """Set `last_scheduled_eval_at` so this home is not re-evaluated by
    another scheduler run until `now + interval`. We also keep the latest
    outcome for debugging."""
    try:
        await raw_db.intelligence_state.update_one(
            {"home_id": home_id},
            {
                "$set": {
                    "last_scheduled_eval_at": now,
                    "last_scheduled_outcome": outcome,
                    "updated_at": now,
                }
            },
        )
    except Exception as e:
        logger.warning("mark_scheduled_eval_complete %s: %r", home_id, e)
