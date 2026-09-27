"""HomeTPM AI Quota & Usage Tracking.

Server-side, account-based, atomic quota enforcement with per-flow
credit weights. Every AI call goes through `reserve_quota()` before the
provider call and `commit_quota()` after — with automatic rollback on
provider failure (except when the call actually incurred cost).

Design decisions:
  · Period: calendar month in UTC (YYYY-MM). Simple, predictable.
  · Reset: lazy — first hit of a new month creates a fresh doc.
  · Storage: two collections
      - `ai_usage_period`  = one aggregate doc per (account_id, period_key)
      - `ai_usage_events`  = one immutable doc per call, TTL 90 days
  · Concurrency: `find_one_and_update` with `$inc` + `$lt` filter provides
    atomic reserve. When the reserve would exceed the cap, the query
    matches nothing → return quota_exceeded.
  · Idempotency: optional `idempotency_key` → if seen in last 15 min, we
    reuse the previously logged event and don't debit again.

Env-driven configuration (all read at call time):
  · AI_QUOTA_FREE             = 10   (credits/month)
  · AI_QUOTA_PREMIUM          = 300
  · AI_W_CHAT                 = 1.0
  · AI_W_ADVICE               = 1.0
  · AI_W_TIPS                 = 0.5
  · AI_W_VISION               = 2.0
  · AI_W_BARCODE              = 0.5
  · AI_ABUSE_PER_MINUTE       = 10   (per-account short-window guard)
"""
from __future__ import annotations

import asyncio
import logging
import os
import uuid
from dataclasses import dataclass, field, asdict
from datetime import datetime, timezone, timedelta
from typing import Any, Dict, Optional

from motor.motor_asyncio import AsyncIOMotorDatabase
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

log = logging.getLogger(__name__)


# ---------- Config helpers -------------------------------------------

def quota_for_tier(tier: str) -> int:
    """Return the monthly credit limit for a tier. Env-overridable."""
    t = (tier or "free").lower()
    if t in ("premium", "lifetime", "family", "business"):
        return int(os.environ.get("AI_QUOTA_PREMIUM", 300))
    return int(os.environ.get("AI_QUOTA_FREE", 10))


_DEFAULT_WEIGHTS = {
    "chat":    1.0,
    "advice":  1.0,   # includes both auto and refresh
    "tips":    0.5,
    "vision":  2.0,
    "barcode": 0.5,
}


def weight_for(flow: str) -> float:
    env_name = f"AI_W_{flow.upper()}"
    v = os.environ.get(env_name)
    if v is not None:
        try:
            return float(v)
        except Exception:
            pass
    return _DEFAULT_WEIGHTS.get(flow, 1.0)


def _period_key(now: Optional[datetime] = None) -> str:
    dt = now or datetime.now(timezone.utc)
    return dt.strftime("%Y-%m")


def _next_period_reset(now: Optional[datetime] = None) -> datetime:
    """First day of next month at 00:00 UTC — when the quota resets."""
    dt = now or datetime.now(timezone.utc)
    y, m = dt.year, dt.month + 1
    if m > 12:
        y, m = y + 1, 1
    return datetime(y, m, 1, tzinfo=timezone.utc)


# ---------- Result types ---------------------------------------------

@dataclass
class QuotaSnapshot:
    tier: str
    used: float
    limit: int
    remaining: float
    reset_at: datetime
    period: str


@dataclass
class ReserveResult:
    ok: bool
    reason: Optional[str] = None      # "quota_exceeded" | "abuse_rate" | None
    snapshot: Optional[QuotaSnapshot] = None
    idempotent_hit: bool = False
    prior_event: Optional[Dict[str, Any]] = None  # populated on idempotent replay


# ---------- Public API -----------------------------------------------

async def ensure_indexes(db: AsyncIOMotorDatabase) -> None:
    """Idempotent index creation. Called once on startup."""
    await db.ai_usage_period.create_index(
        [("account_id", 1), ("period_key", 1)], unique=True,
    )
    await db.ai_usage_events.create_index(
        [("account_id", 1), ("created_at", -1)],
    )
    # TTL 90 days — automatic cleanup of old event logs.
    try:
        await db.ai_usage_events.create_index(
            "created_at", expireAfterSeconds=90 * 86400,
        )
    except Exception:
        # Ignore if index already exists with different options.
        pass
    # Idempotency key index — sparse, 15-minute effective window enforced
    # in code (not TTL, because we want the doc to survive as an event).
    await db.ai_usage_events.create_index(
        [("account_id", 1), ("idempotency_key", 1)],
        partialFilterExpression={"idempotency_key": {"$type": "string"}},
    )


async def get_snapshot(
    db: AsyncIOMotorDatabase, account_id: str, tier: str,
) -> QuotaSnapshot:
    """Read-only view of the current usage. Used by GET /api/ai/quota."""
    now = datetime.now(timezone.utc)
    pk = _period_key(now)
    doc = await db.ai_usage_period.find_one(
        {"account_id": account_id, "period_key": pk}, {"_id": 0},
    )
    limit = quota_for_tier(tier)
    used = float((doc or {}).get("credits_used", 0.0))
    return QuotaSnapshot(
        tier=tier,
        used=round(used, 3),
        limit=limit,
        remaining=max(0.0, limit - used),
        reset_at=_next_period_reset(now),
        period=pk,
    )


async def reserve(
    db: AsyncIOMotorDatabase,
    *,
    account_id: str,
    tier: str,
    flow: str,
    idempotency_key: Optional[str] = None,
) -> ReserveResult:
    """Atomically reserve `weight_for(flow)` credits from the account's
    monthly bucket. Returns ReserveResult(ok=False) with reason when
    over-limit or when the short-window abuse guard trips.

    Idempotency: if `idempotency_key` matches an event created in the
    last 15 minutes, we return that prior event WITHOUT debiting again.
    """
    now = datetime.now(timezone.utc)
    pk = _period_key(now)
    weight = weight_for(flow)
    limit = quota_for_tier(tier)

    # --- Idempotency short-circuit ---
    if idempotency_key:
        cutoff = now - timedelta(minutes=15)
        prior = await db.ai_usage_events.find_one(
            {"account_id": account_id, "idempotency_key": idempotency_key,
             "created_at": {"$gte": cutoff}},
            {"_id": 0},
        )
        if prior:
            snap = await get_snapshot(db, account_id, tier)
            return ReserveResult(
                ok=True, snapshot=snap,
                idempotent_hit=True, prior_event=prior,
            )

    # --- Abuse guard: no more than N calls/minute per account ---
    abuse_max = int(os.environ.get("AI_ABUSE_PER_MINUTE", 10))
    one_min_ago = now - timedelta(minutes=1)
    recent = await db.ai_usage_events.count_documents(
        {"account_id": account_id, "created_at": {"$gte": one_min_ago}},
    )
    if recent >= abuse_max:
        snap = await get_snapshot(db, account_id, tier)
        return ReserveResult(ok=False, reason="abuse_rate", snapshot=snap)

    # --- Atomic reserve: only proceed if used+weight <= limit ---
    # We deliberately split the upsert-vs-update paths so the "over quota"
    # branch doesn't accidentally create a fresh doc via upsert when the
    # existing one is over-limit.
    try:
        doc = await db.ai_usage_period.find_one_and_update(
            {"account_id": account_id, "period_key": pk,
             "credits_used": {"$lte": max(0.0, limit - weight)}},
            {"$inc": {"credits_used": weight, "requests": 1},
             "$setOnInsert": {"tier": tier, "first_request_at": now,
                              "created_at": now,
                              "reset_at": _next_period_reset(now)},
             "$set": {"last_request_at": now, "updated_at": now,
                      "tier_at_last_call": tier}},
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )
    except DuplicateKeyError:
        # Doc exists but is over-limit → reserve failed.
        doc = None
    if doc is None:
        # Reserve failed → over quota. Read snapshot for the response.
        snap = await get_snapshot(db, account_id, tier)
        return ReserveResult(ok=False, reason="quota_exceeded", snapshot=snap)

    used = float(doc.get("credits_used", 0.0))
    snap = QuotaSnapshot(
        tier=tier, used=round(used, 3), limit=limit,
        remaining=max(0.0, limit - used),
        reset_at=_next_period_reset(now), period=pk,
    )
    return ReserveResult(ok=True, snapshot=snap)


async def rollback(
    db: AsyncIOMotorDatabase,
    *, account_id: str, flow: str,
) -> None:
    """Refund the weight reserved by `reserve()`. Only called when the
    provider call FAILED BEFORE any billable work happened (e.g. network
    error, kill switch tripped after reserve). Never refund on 200
    responses even if downstream parsing failed — the call cost real money.
    """
    now = datetime.now(timezone.utc)
    pk = _period_key(now)
    weight = weight_for(flow)
    await db.ai_usage_period.update_one(
        {"account_id": account_id, "period_key": pk},
        {"$inc": {"credits_used": -weight, "requests": -1},
         "$set": {"updated_at": now}},
    )


async def log_event(
    db: AsyncIOMotorDatabase,
    *,
    account_id: str,
    tier: str,
    flow: str,
    model: str,
    provider: str,
    input_tokens: int,
    output_tokens: int,
    total_tokens: int,
    cost_usd: float,
    latency_ms: int,
    status: str,                     # "ok" | "provider_error" | "timeout" | "budget"
    idempotency_key: Optional[str] = None,
    request_id: Optional[str] = None,
    extra: Optional[Dict[str, Any]] = None,
) -> None:
    """Insert an immutable usage event. Used by observability."""
    now = datetime.now(timezone.utc)
    doc = {
        "id": request_id or str(uuid.uuid4()),
        "account_id": account_id,
        "tier": tier,
        "flow": flow,
        "model": model,
        "provider": provider,
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "total_tokens": total_tokens,
        "cost_usd": round(float(cost_usd or 0.0), 6),
        "latency_ms": int(latency_ms),
        "status": status,
        "created_at": now,
        "period_key": _period_key(now),
    }
    if idempotency_key:
        doc["idempotency_key"] = idempotency_key
    if extra:
        doc["extra"] = extra
    try:
        await db.ai_usage_events.insert_one(doc)
    except Exception as e:
        # Never break the AI flow because logging failed.
        log.exception("ai_usage_events insert failed: %s", e)
    # Update the period doc's cost_usd_total + breakdown
    try:
        await db.ai_usage_period.update_one(
            {"account_id": account_id, "period_key": _period_key(now)},
            {"$inc": {"cost_usd_total": round(float(cost_usd or 0.0), 6),
                      f"breakdown.{flow}": 1}},
        )
    except Exception:
        pass
