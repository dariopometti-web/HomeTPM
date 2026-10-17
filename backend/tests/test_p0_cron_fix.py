"""
Surgical tests for the P0 CRON FIX (Jun 2026).

Verifies the five contracts called out in the brief:
  1. auth missing/wrong → endpoint does NOT schedule any background work
  2. valid auth        → returns 2xx immediately
  3. valid auth        → background batch IS scheduled
  4. exceptions in the background task are caught & observed, not leaked
  5. no regression of the per-home atomic claim lock (idempotency primitive)

What this file deliberately avoids:
  * Real AI calls (mocked at the engine boundary via monkeypatching the
    `_evaluate_home_pipeline` symbol imported inside server.py)
  * Real push dispatches (same approach — `_dispatch_push_for_new_insights`
    is monkeypatched to a no-op coroutine)
  * Real Mongo writes beyond the lock collection (we patch
    `_psched.select_due_homes` to return a controlled fixture so the test
    never depends on seed data)
  * Any provider-external network call

Run with:
    pytest /app/backend/tests/test_p0_cron_fix.py -v
"""

from __future__ import annotations

import asyncio
import logging
import os
import sys
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, "/app/backend")

# Importing server.py has heavy startup side effects (mongo client etc.);
# we rely on the backend being configured via .env already (which the
# process environment provides). The TestClient uses the FastAPI app
# directly, no network hop.
import server  # type: ignore  # noqa: E402

ENDPOINT = "/api/internal/intelligence/evaluate-due"
SECRET_ENV = "WEBHOOK_CRON_SECRET"


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture
def secret(monkeypatch):
    """Set a deterministic secret for the duration of the test."""
    s = "test-secret-" + os.urandom(4).hex()
    monkeypatch.setenv(SECRET_ENV, s)
    return s


@pytest.fixture
def client():
    return TestClient(server.app)


@pytest.fixture
def kill_switches_off(monkeypatch):
    """Force both kill switches to the ENABLED state so the handler
    reaches the BackgroundTask scheduling code path."""
    monkeypatch.setattr(server._psched, "is_scheduler_enabled", lambda: True)
    monkeypatch.setattr(
        server._ie, "INTELLIGENCE_CONFIG",
        {**server._ie.INTELLIGENCE_CONFIG, "enabled": True},
    )


@pytest.fixture
def spy_background(monkeypatch):
    """Replace `_background_evaluate_due` with a spy that records
    invocations WITHOUT running the real batch."""
    calls = []

    async def _spy(now):
        calls.append(now)

    monkeypatch.setattr(server, "_background_evaluate_due", _spy)
    return calls


# ---------------------------------------------------------------------------
# Contract #1 — auth missing / wrong → NO background scheduling
# ---------------------------------------------------------------------------

def test_no_auth_header_returns_401_and_no_background(client, secret, kill_switches_off, spy_background):
    r = client.post(ENDPOINT)
    assert r.status_code == 401, r.text
    assert r.json()["detail"] == "invalid_webhook_secret"
    assert spy_background == [], "background task MUST NOT be scheduled on auth failure"


def test_wrong_bearer_returns_401_and_no_background(client, secret, kill_switches_off, spy_background):
    r = client.post(ENDPOINT, headers={"Authorization": "Bearer definitely-wrong"})
    assert r.status_code == 401, r.text
    assert r.json()["detail"] == "invalid_webhook_secret"
    assert spy_background == []


def test_malformed_authorization_returns_401_and_no_background(client, secret, kill_switches_off, spy_background):
    r = client.post(ENDPOINT, headers={"Authorization": "Basic abc"})
    assert r.status_code == 401, r.text
    assert spy_background == []


def test_missing_secret_env_returns_503_and_no_background(client, monkeypatch, kill_switches_off, spy_background):
    monkeypatch.delenv(SECRET_ENV, raising=False)
    r = client.post(ENDPOINT, headers={"Authorization": "Bearer anything"})
    assert r.status_code == 503, r.text
    assert r.json()["detail"] == "webhook_cron_not_configured"
    assert spy_background == []


# ---------------------------------------------------------------------------
# Contract #2 — valid auth → 2xx IMMEDIATELY
# ---------------------------------------------------------------------------

def test_valid_auth_returns_2xx_fast(client, secret, kill_switches_off, spy_background):
    r = client.post(ENDPOINT, headers={"Authorization": f"Bearer {secret}"})
    assert r.status_code == 200, r.text
    body = r.json()
    # The ACK is intentionally not claiming "completed" — the brief
    # requires a semantic "accepted/started" response.
    assert body.get("status") == "accepted"
    assert "scheduled_at" in body
    # And the ACK body must NOT contain any per-home result array —
    # that was the previous blocking behaviour.
    assert "results" not in body
    assert "evaluated" not in body


def test_scheduler_disabled_short_circuits_without_background(client, secret, monkeypatch, spy_background):
    monkeypatch.setattr(server._psched, "is_scheduler_enabled", lambda: False)
    r = client.post(ENDPOINT, headers={"Authorization": f"Bearer {secret}"})
    assert r.status_code == 200, r.text
    assert r.json() == {"skipped": True, "reason": "scheduler_disabled"}
    assert spy_background == [], "kill-switched call must not schedule bg work"


def test_engine_disabled_short_circuits_without_background(client, secret, monkeypatch, spy_background):
    monkeypatch.setattr(server._psched, "is_scheduler_enabled", lambda: True)
    monkeypatch.setattr(
        server._ie, "INTELLIGENCE_CONFIG",
        {**server._ie.INTELLIGENCE_CONFIG, "enabled": False},
    )
    r = client.post(ENDPOINT, headers={"Authorization": f"Bearer {secret}"})
    assert r.status_code == 200, r.text
    assert r.json() == {"skipped": True, "reason": "engine_disabled"}
    assert spy_background == []


# ---------------------------------------------------------------------------
# Contract #3 — valid auth → background batch IS scheduled
# ---------------------------------------------------------------------------

def test_valid_auth_schedules_background(client, secret, kill_switches_off, spy_background):
    r = client.post(ENDPOINT, headers={"Authorization": f"Bearer {secret}"})
    assert r.status_code == 200, r.text
    # BackgroundTasks are awaited by Starlette AFTER the response. The
    # TestClient uses httpx + wsgi in a sync wrapper that completes the
    # bg task before returning — so by the time .post() returns our spy
    # has already been called exactly once.
    assert len(spy_background) == 1, f"expected exactly 1 bg schedule, got {len(spy_background)}"
    # The scheduled timestamp must be a timezone-aware UTC datetime.
    sched = spy_background[0]
    assert isinstance(sched, datetime)
    assert sched.tzinfo is not None


# ---------------------------------------------------------------------------
# Contract #4 — exceptions in the bg task are swallowed, logged, and
#               produce a scheduled_evaluation_background_error event
# ---------------------------------------------------------------------------

def test_background_task_top_level_exception_is_contained(monkeypatch, caplog):
    """Call `_background_evaluate_due` directly and assert that:
      * a crashing `_run_scheduler_batch` does NOT propagate;
      * the dispatcher logs the exception (so no 'Future exception
        was never retrieved' warning class);
      * an observability event is emitted.
    """
    async def _boom(now):
        raise RuntimeError("boom-test")

    monkeypatch.setattr(server, "_run_scheduler_batch", _boom)

    events = []

    def _capture(name, **kw):
        events.append((name, kw))

    monkeypatch.setattr(server._psched, "log_event", _capture)

    with caplog.at_level(logging.ERROR):
        asyncio.get_event_loop().run_until_complete(
            server._background_evaluate_due(datetime.now(timezone.utc))
        )

    error_events = [e for e in events if e[0] == "scheduled_evaluation_background_error"]
    assert error_events, f"expected a background_error observability event, got {events}"
    assert error_events[0][1].get("home_id") == "*"
    assert "boom-test" in (error_events[0][1].get("reason") or "")
    # Logging must have recorded the exception stack.
    assert any("scheduler background task crashed" in r.message for r in caplog.records)


def test_per_home_exception_does_not_abort_batch(monkeypatch):
    """A single home blowing up in the pipeline must NOT prevent the
    rest of the batch from running — the per-home try/except is the
    isolation primitive. This also exercises the lock release path."""
    now = datetime.now(timezone.utc)

    due_fixture = [
        {"home_id": "home-a", "account_id": "acct-1"},
        {"home_id": "home-b", "account_id": "acct-1"},
        {"home_id": "home-c", "account_id": "acct-1"},
    ]

    async def _select_due(db, now, limit, **kw):
        return due_fixture

    locks_issued = []
    locks_released = []

    async def _claim(db, home_id, now):
        lock = {"home_id": home_id, "token": f"tok-{home_id}"}
        locks_issued.append(home_id)
        return lock

    async def _release(db, lock):
        locks_released.append(lock["home_id"])

    pipeline_calls = []

    async def _pipeline(home_id, account_id, actor):
        pipeline_calls.append(home_id)
        if home_id == "home-b":
            raise RuntimeError("one-home-bang")
        return {"new_insights": [], "gate": {"allowed": False, "reason": "no_change"}}

    async def _dispatch(home_id, account_id, new_insights, now):
        return {"sent": 0}

    async def _mark(db, home_id, now, outcome, **kw):
        return None

    monkeypatch.setattr(server._psched, "batch_max_homes", lambda: 100)
    monkeypatch.setattr(server._psched, "select_due_homes", _select_due)
    monkeypatch.setattr(server._psched, "claim_home", _claim)
    monkeypatch.setattr(server._psched, "release_home", _release)
    monkeypatch.setattr(server._psched, "mark_scheduled_eval_complete", _mark)
    monkeypatch.setattr(server._psched, "log_event", lambda *a, **kw: None)
    monkeypatch.setattr(server, "_evaluate_home_pipeline", _pipeline)
    monkeypatch.setattr(server, "_dispatch_push_for_new_insights", _dispatch)

    asyncio.get_event_loop().run_until_complete(server._run_scheduler_batch(now))

    # All three homes were attempted — the exception in home-b did NOT
    # short-circuit the loop.
    assert pipeline_calls == ["home-a", "home-b", "home-c"]
    # And EVERY home that was claimed was released — no leaked locks.
    assert sorted(locks_issued) == sorted(locks_released) == ["home-a", "home-b", "home-c"]


# ---------------------------------------------------------------------------
# Contract #5 — no regression of lock/idempotency primitive
# ---------------------------------------------------------------------------

def test_locked_home_is_skipped_not_evaluated(monkeypatch):
    """When `claim_home` returns None (another worker holds the lock)
    the loop must skip that home, NOT evaluate it, and NOT call
    release_home for a lock it never obtained."""
    now = datetime.now(timezone.utc)

    async def _select_due(db, now, limit, **kw):
        return [{"home_id": "home-locked", "account_id": "acct-1"}]

    async def _claim(db, home_id, now):
        return None  # already locked by another worker

    pipeline_calls = []
    release_calls = []

    async def _pipeline(home_id, account_id, actor):
        pipeline_calls.append(home_id)
        return {"new_insights": [], "gate": {}}

    async def _release(db, lock):
        release_calls.append(lock)

    monkeypatch.setattr(server._psched, "batch_max_homes", lambda: 100)
    monkeypatch.setattr(server._psched, "select_due_homes", _select_due)
    monkeypatch.setattr(server._psched, "claim_home", _claim)
    monkeypatch.setattr(server._psched, "release_home", _release)
    monkeypatch.setattr(server._psched, "log_event", lambda *a, **kw: None)
    monkeypatch.setattr(server, "_evaluate_home_pipeline", _pipeline)

    asyncio.get_event_loop().run_until_complete(server._run_scheduler_batch(now))

    assert pipeline_calls == [], "locked home must NOT be evaluated"
    assert release_calls == [], "release_home must NOT be called when claim returned None"
