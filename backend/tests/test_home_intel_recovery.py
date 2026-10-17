"""Home Intelligence Recovery — P1 (premium source), P4 (cycle windows,
Europe/Rome DST), P5 (orphan exclusion + progressive batching), push
registration diagnostics. No real AI calls, no real push."""
from __future__ import annotations

import asyncio
import sys
import uuid
from datetime import datetime, timedelta, timezone

import pytest

sys.path.insert(0, "/app/backend")
from dotenv import load_dotenv  # noqa: E402

load_dotenv("/app/backend/.env")

import server  # noqa: E402
import proactive_scheduler as ps  # noqa: E402

def run(coro):
    # Same loop as the other scheduler suites: Motor binds its pool to the
    # first loop that awaits it.
    return asyncio.get_event_loop().run_until_complete(coro)


def utc(*a):
    return datetime(*a, tzinfo=timezone.utc)


# ---------------------------------------------------------------- P4 cycles
@pytest.mark.parametrize("now,expected_id,expected_start", [
    # Summer (CEST, UTC+2): 12:15 Rome == 10:15 UTC
    (utc(2026, 7, 1, 10, 15, 0), "2026-07-01T12:15@Europe/Rome", utc(2026, 7, 1, 10, 15)),
    (utc(2026, 7, 1, 10, 14, 59), "2026-07-01T00:15@Europe/Rome", utc(2026, 6, 30, 22, 15)),
    (utc(2026, 7, 1, 11, 15, 0), "2026-07-01T12:15@Europe/Rome", utc(2026, 7, 1, 10, 15)),
    (utc(2026, 6, 30, 22, 15, 1), "2026-07-01T00:15@Europe/Rome", utc(2026, 6, 30, 22, 15)),
    # Winter (CET, UTC+1): 12:15 Rome == 11:15 UTC
    (utc(2026, 1, 10, 11, 15, 0), "2026-01-10T12:15@Europe/Rome", utc(2026, 1, 10, 11, 15)),
    (utc(2026, 1, 10, 10, 15, 0), "2026-01-10T00:15@Europe/Rome", utc(2026, 1, 9, 23, 15)),
    (utc(2026, 1, 9, 23, 15, 0), "2026-01-10T00:15@Europe/Rome", utc(2026, 1, 9, 23, 15)),
    (utc(2026, 1, 9, 22, 15, 0), "2026-01-09T12:15@Europe/Rome", utc(2026, 1, 9, 11, 15)),
    # DST switch days
    (utc(2026, 3, 29, 10, 15, 0), "2026-03-29T12:15@Europe/Rome", utc(2026, 3, 29, 10, 15)),
    (utc(2026, 10, 25, 11, 15, 0), "2026-10-25T12:15@Europe/Rome", utc(2026, 10, 25, 11, 15)),
])
def test_current_cycle_dst(now, expected_id, expected_start):
    cid, start = ps.current_cycle(now)
    assert cid == expected_id
    assert start == expected_start


def test_cron_jitter_does_not_skip_cycle():
    """Home evaluated at 12:15:02 must be due at a fire 00:15:01 (the old
    rigid 12h cutoff skipped it)."""
    evaluated_at = utc(2026, 7, 1, 10, 15, 2)
    next_fire = utc(2026, 7, 1, 22, 15, 1)
    _, start = ps.current_cycle(next_fire)
    assert evaluated_at < start


def test_crons_yml_covers_both_dst_offsets():
    txt = open("/app/.emergent/crons.yml").read()
    assert 'cron: "15 10,11,22,23 * * *"' in txt


# ---------------------------------------------------------------- DB fixtures
db = server._raw_db


def _seed_home(with_member=True, last_eval=None):
    hid, acc = uuid.uuid4().hex, uuid.uuid4().hex
    now = datetime.now(timezone.utc)
    run(db.homes.insert_one({"id": hid, "owner_account_id": acc, "name": "t-recovery", "created_at": now}))
    if with_member:
        run(db.home_memberships.insert_one({"account_id": acc, "home_id": hid, "role": "owner", "created_at": now}))
    if last_eval is not None:
        run(db.intelligence_state.insert_one({"home_id": hid, "last_scheduled_eval_at": last_eval}))
    return hid, acc


def _cleanup(hids):
    for c in ("homes",):
        run(db[c].delete_many({"id": {"$in": hids}}))
    for c in ("home_memberships", "intelligence_state", "subscriptions"):
        run(db[c].delete_many({"home_id": {"$in": hids}}))


# ---------------------------------------------------------------- P5
def test_orphan_states_never_selected_and_not_deleted():
    orphan = uuid.uuid4().hex
    run(db.intelligence_state.insert_one({"home_id": orphan}))
    nomember, _ = _seed_home(with_member=False)
    good, acc = _seed_home()
    try:
        due = run(ps.select_due_homes(db, now=datetime.now(timezone.utc), limit=100000))
        ids = {d["home_id"] for d in due}
        assert good in ids
        assert orphan not in ids
        assert nomember not in ids
        assert run(db.intelligence_state.count_documents({"home_id": orphan})) == 1
        assert next(d for d in due if d["home_id"] == good)["account_id"] == acc
    finally:
        run(db.intelligence_state.delete_many({"home_id": orphan}))
        _cleanup([nomember, good])


def test_select_respects_cycle_and_exclude():
    now = datetime.now(timezone.utc)
    _, start = ps.current_cycle(now)
    fresh, _ = _seed_home(last_eval=start + timedelta(seconds=5))
    stale, _ = _seed_home(last_eval=start - timedelta(seconds=1))
    try:
        ids = {d["home_id"] for d in run(ps.select_due_homes(db, now=now, limit=100000))}
        assert stale in ids and fresh not in ids
        ids2 = {d["home_id"] for d in run(ps.select_due_homes(db, now=now, limit=100000, exclude=[stale]))}
        assert stale not in ids2
    finally:
        _cleanup([fresh, stale])


def test_batch_processes_all_homes_beyond_cap_and_never_loops(monkeypatch):
    """Batch cap 2, 5 due homes, one always failing: all 5 attempted once,
    the failing one is NOT retried inside the same fire."""
    homes = [{"home_id": f"h{i}", "account_id": "a"} for i in range(5)]
    calls = []

    async def _select(db_, now, limit, exclude=None):
        ex = set(exclude or [])
        return [h for h in homes if h["home_id"] not in ex][:limit]

    async def _eval(home_id, account_id, now, cycle_id):
        calls.append(home_id)
        return ("failed", 0) if home_id == "h1" else ("evaluated", 1)

    runs = []

    async def _rec(db_, r):
        runs.append(r)

    monkeypatch.setattr(server._psched, "batch_max_homes", lambda: 2)
    monkeypatch.setattr(server._psched, "select_due_homes", _select)
    monkeypatch.setattr(server._psched, "record_scheduler_run", _rec)
    monkeypatch.setattr(server._psched, "log_event", lambda *a, **k: None)
    monkeypatch.setattr(server, "_evaluate_scheduled_home", _eval)
    run(server._run_scheduler_batch(datetime.now(timezone.utc)))
    assert sorted(calls) == ["h0", "h1", "h2", "h3", "h4"]
    assert runs[0]["evaluated"] == 4 and runs[0]["failed"] == 1 and runs[0]["push_sent"] == 4
    assert runs[0]["batches"] == 3


def test_batch_respects_max_batches_ceiling(monkeypatch):
    counter = {"n": 0}

    async def _select(db_, now, limit, exclude=None):
        counter["n"] += 1
        return [{"home_id": uuid.uuid4().hex, "account_id": "a"}]

    async def _eval(**kw):
        return "evaluated", 0

    async def _rec(db_, r):
        return None

    monkeypatch.setattr(server._psched, "max_batches_per_run", lambda: 3)
    monkeypatch.setattr(server._psched, "select_due_homes", _select)
    monkeypatch.setattr(server._psched, "record_scheduler_run", _rec)
    monkeypatch.setattr(server._psched, "log_event", lambda *a, **k: None)
    monkeypatch.setattr(server, "_evaluate_scheduled_home", _eval)
    run(server._run_scheduler_batch(datetime.now(timezone.utc)))
    assert counter["n"] == 3


# ---------------------------------------------------------------- P1
def _ctx_premium(hid, acc):
    th = server._current_home_id.set(hid)
    ta = server._current_account_id.set(acc)
    try:
        home_doc = run(db.homes.find_one({"id": hid}, {"_id": 0}))
        ctx = run(server._build_insight_context(hid, home_doc, {}, [], [], [], [], {"id": acc}))
        return ctx.is_premium
    finally:
        server._current_home_id.reset(th)
        server._current_account_id.reset(ta)


@pytest.mark.parametrize("sub,expected", [
    (None, False),
    ({"tier": "free"}, False),
    ({"tier": "premium", "expires_at": "FUTURE"}, True),
    ({"tier": "premium", "expires_at": "PAST"}, False),
    ({"tier": "premium", "expires_at": None}, True),
    ({"tier": "lifetime", "expires_at": "PAST"}, True),
    ({"plan": "premium", "expires_at": "FUTURE"}, True),
])
def test_premium_resolved_from_subscriptions(sub, expected):
    hid, acc = _seed_home()
    now = datetime.now(timezone.utc)
    try:
        # preferences.tier must be IGNORED (legacy field).
        if sub is not None:
            doc = {"id": server.SUB_ID, "home_id": hid, **sub}
            if doc.get("expires_at") == "FUTURE":
                doc["expires_at"] = now + timedelta(days=10)
            elif doc.get("expires_at") == "PAST":
                doc["expires_at"] = now - timedelta(days=1)
            run(db.subscriptions.insert_one(doc))
        assert _ctx_premium(hid, acc) is expected
        # read-only: no default subscription doc created by the engine
        if sub is None:
            assert run(db.subscriptions.count_documents({"home_id": hid})) == 0
    finally:
        _cleanup([hid])


def test_premium_of_other_home_does_not_leak():
    a, acc_a = _seed_home()
    b, _ = _seed_home()
    try:
        run(db.subscriptions.insert_one({"id": server.SUB_ID, "home_id": b, "tier": "premium",
                                         "expires_at": datetime.now(timezone.utc) + timedelta(days=5)}))
        assert _ctx_premium(a, acc_a) is False
    finally:
        _cleanup([a, b])


# ---------------------------------------------------------------- upgrade path
def test_gated_not_premium_does_not_store_fingerprint():
    p = server._gated_state_patch("fp1", "v", "not_premium")
    assert "last_fingerprint" not in p and p["last_gate_reason"] == "not_premium"
    p2 = server._gated_state_patch("fp1", "v", "no_candidates")
    assert p2["last_fingerprint"] == "fp1"


# ---------------------------------------------------------------- concurrency
def test_post_claim_recheck_skips_home_done_by_concurrent_fire():
    now = datetime.now(timezone.utc)
    _, start = ps.current_cycle(now)
    hid, acc = _seed_home(last_eval=start + timedelta(seconds=1))
    try:
        outcome, sent = run(server._evaluate_scheduled_home(
            home_id=hid, account_id=acc, now=now, cycle_id="x"))
        assert outcome == "locked" and sent == 0
        st = run(db.intelligence_state.find_one({"home_id": hid}))
        assert st.get("scheduler_lock") is None  # lock released
    finally:
        _cleanup([hid])
