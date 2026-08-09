"""
Iteration 26 (Postpone) + Iteration 27 (Suggestions + is_suggestion + Health Score exclusion)
Backend regression tests.
"""
import os
import time
import pytest
import requests
from datetime import datetime, timedelta, timezone

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "").rstrip("/")
if not BASE_URL:
    # Frontend .env uses EXPO_PUBLIC_BACKEND_URL; fall back to that file explicitly.
    with open("/app/frontend/.env") as f:
        for line in f:
            if line.startswith("EXPO_PUBLIC_BACKEND_URL="):
                BASE_URL = line.split("=", 1)[1].strip().strip('"').rstrip("/")
                break

API = f"{BASE_URL}/api"


@pytest.fixture(scope="module")
def s():
    sess = requests.Session()
    sess.headers.update({"Content-Type": "application/json"})
    return sess


def _iso(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.isoformat().replace("+00:00", "Z")


# ======================================================================
# Iteration 26 — Postpone endpoint
# ======================================================================
class TestPostpone:
    @pytest.fixture(scope="class")
    def task_ctx(self, s):
        r = s.get(f"{API}/tasks")
        assert r.status_code == 200, r.text
        tasks = r.json()
        assert len(tasks) > 0, "Need at least one task in DB"
        task = tasks[0]
        return {
            "id": task["id"],
            "orig_next_due": task["next_due"],
            "orig_postpone_count": int(task.get("postpone_count") or 0),
        }

    def test_1_postpone_days_3(self, s, task_ctx):
        r = s.post(f"{API}/tasks/{task_ctx['id']}/postpone", json={"days": 3})
        assert r.status_code == 200, r.text
        data = r.json()
        orig = datetime.fromisoformat(task_ctx["orig_next_due"].replace("Z", "+00:00"))
        new_nd = datetime.fromisoformat(data["next_due"].replace("Z", "+00:00"))
        # postpone anchors at max(now, prev_nd); prev_nd is orig (future) so new = orig + 3d
        expected = orig + timedelta(days=3)
        delta = abs((new_nd - expected).total_seconds())
        assert delta < 60, f"expected ~{expected}, got {new_nd}, diff={delta}s"
        # postpone_count increments from whatever the DB currently has
        assert data["postpone_count"] == task_ctx["orig_postpone_count"] + 1, \
            f"expected {task_ctx['orig_postpone_count']+1}, got {data['postpone_count']}"
        assert data.get("last_postponed_at") is not None
        lp = datetime.fromisoformat(data["last_postponed_at"].replace("Z", "+00:00"))
        assert (datetime.now(timezone.utc) - lp).total_seconds() < 60
        task_ctx["after_days3"] = data["next_due"]
        task_ctx["count_after_1"] = data["postpone_count"]

    def test_2_postpone_days_7(self, s, task_ctx):
        r = s.post(f"{API}/tasks/{task_ctx['id']}/postpone", json={"days": 7})
        assert r.status_code == 200, r.text
        data = r.json()
        prev = datetime.fromisoformat(task_ctx["after_days3"].replace("Z", "+00:00"))
        new_nd = datetime.fromisoformat(data["next_due"].replace("Z", "+00:00"))
        expected = prev + timedelta(days=7)
        assert abs((new_nd - expected).total_seconds()) < 60
        assert data["postpone_count"] == task_ctx["count_after_1"] + 1

    def test_3_postpone_until_future(self, s, task_ctx):
        target = datetime.now(timezone.utc) + timedelta(days=5)
        r = s.post(f"{API}/tasks/{task_ctx['id']}/postpone", json={"until": _iso(target)})
        assert r.status_code == 200, r.text
        data = r.json()
        new_nd = datetime.fromisoformat(data["next_due"].replace("Z", "+00:00"))
        assert abs((new_nd - target).total_seconds()) < 60

    def test_4_postpone_until_past_400(self, s, task_ctx):
        past = datetime.now(timezone.utc) - timedelta(days=2)
        r = s.post(f"{API}/tasks/{task_ctx['id']}/postpone", json={"until": _iso(past)})
        assert r.status_code == 400, r.text
        detail = str(r.json().get("detail", "")).lower()
        assert "future" in detail or "past" in detail

    def test_5_postpone_empty_body_400(self, s, task_ctx):
        r = s.post(f"{API}/tasks/{task_ctx['id']}/postpone", json={})
        assert r.status_code == 400, r.text
        detail = str(r.json().get("detail", "")).lower()
        assert "days" in detail or "until" in detail

    def test_6_postpone_unknown_task_404(self, s):
        r = s.post(f"{API}/tasks/00000000-0000-0000-0000-000000000000/postpone", json={"days": 1})
        assert r.status_code == 404

    def test_7_regression_completion_after_postpone(self, s, task_ctx):
        # Get current next_due of postponed task
        r = s.get(f"{API}/tasks?task_id={task_ctx['id']}")
        # Get all tasks and find ours
        r = s.get(f"{API}/tasks")
        task = next((t for t in r.json() if t["id"] == task_ctx["id"]), None)
        assert task is not None
        prev_nd = datetime.fromisoformat(task["next_due"].replace("Z", "+00:00"))

        r = s.post(f"{API}/completions", json={"task_id": task_ctx["id"]})
        assert r.status_code == 200, r.text

        # Refetch task
        r = s.get(f"{API}/tasks")
        task = next((t for t in r.json() if t["id"] == task_ctx["id"]), None)
        new_nd = datetime.fromisoformat(task["next_due"].replace("Z", "+00:00"))
        assert new_nd >= prev_nd, f"advance_next_due should not go backward: prev={prev_nd}, new={new_nd}"


# ======================================================================
# Iteration 27 — Suggestions with last_done + is_suggestion + Health Score
# ======================================================================
class TestSuggestions:
    @pytest.fixture(scope="class")
    def ctx(self):
        return {}

    def test_1_create_appliance(self, s, ctx):
        r = s.post(f"{API}/appliances", json={
            "name": "TEST_Washer",
            "category_key": "washer",
            "room_id": None,
        })
        assert r.status_code == 200, r.text
        data = r.json()
        assert "id" in data
        ctx["appliance_id"] = data["id"]

    def test_2_initial_health_score(self, s, ctx):
        r = s.get(f"{API}/health-score")
        assert r.status_code == 200, r.text
        data = r.json()
        assert "score" in data
        ctx["initial_score"] = data["score"]

    def test_3_get_suggestions(self, s, ctx):
        r = s.get(f"{API}/maintenance-suggestions/washer")
        assert r.status_code == 200, r.text
        data = r.json()
        # Response can be list or {suggestions: []}
        suggestions = data if isinstance(data, list) else data.get("suggestions", [])
        assert len(suggestions) >= 2

    def test_4_apply_suggestions_with_last_done_map(self, s, ctx):
        now = datetime.now(timezone.utc)
        three_days_ago = now - timedelta(days=3)
        payload = {
            "indices": [0, 1],
            "last_done": {"0": _iso(three_days_ago)},
        }
        r = s.post(f"{API}/appliances/{ctx['appliance_id']}/apply-suggestions", json=payload)
        assert r.status_code == 200, r.text
        data = r.json()
        assert data.get("count") == 2 or len(data.get("created_task_ids", [])) == 2
        ctx["task_ids"] = data.get("created_task_ids", [])
        assert len(ctx["task_ids"]) == 2

    def test_5_verify_created_tasks(self, s, ctx):
        r = s.get(f"{API}/tasks?appliance_id={ctx['appliance_id']}")
        assert r.status_code == 200, r.text
        tasks = r.json()
        # Sort tasks by their creation via ordering of returned ids
        by_id = {t["id"]: t for t in tasks}
        t0 = by_id[ctx["task_ids"][0]]
        t1 = by_id[ctx["task_ids"][1]]
        ctx["t0"] = t0
        ctx["t1"] = t1

        # Index 0 KNOWN: is_suggestion False, last_completed_at ~3d ago
        assert t0["is_suggestion"] is False, f"t0 is_suggestion should be False, got {t0.get('is_suggestion')}"
        assert t0.get("last_completed_at") is not None
        lc = datetime.fromisoformat(t0["last_completed_at"].replace("Z", "+00:00"))
        now = datetime.now(timezone.utc)
        assert 2.5 * 86400 < (now - lc).total_seconds() < 3.5 * 86400
        # next_due ~ 27 days from now (3d ago + monthly ≈ 30d). Monthly uses calendar month replace; allow +/- 4 days
        nd = datetime.fromisoformat(t0["next_due"].replace("Z", "+00:00"))
        days_from_now = (nd - now).total_seconds() / 86400
        assert 23 <= days_from_now <= 31, f"t0 next_due should be ~27 days ahead, got {days_from_now}"

        # Index 1 UNKNOWN: is_suggestion True, last_completed_at None, next_due ~ now+30d
        assert t1["is_suggestion"] is True, f"t1 is_suggestion should be True, got {t1.get('is_suggestion')}"
        assert t1.get("last_completed_at") is None
        nd1 = datetime.fromisoformat(t1["next_due"].replace("Z", "+00:00"))
        days_from_now = (nd1 - now).total_seconds() / 86400
        assert 27 <= days_from_now <= 32, f"t1 next_due should be ~30 days ahead, got {days_from_now}"

    def test_6_health_score_unchanged_delta_lt_5(self, s, ctx):
        r = s.get(f"{API}/health-score")
        assert r.status_code == 200, r.text
        new_score = r.json()["score"]
        delta = abs(new_score - ctx["initial_score"])
        assert delta < 5, f"Health score delta must be <5 (suggestions excluded): initial={ctx['initial_score']}, new={new_score}"

    def test_7_patch_promote_suggestion(self, s, ctx):
        tid = ctx["t1"]["id"]
        r = s.patch(f"{API}/tasks/{tid}", json={"is_suggestion": False})
        assert r.status_code == 200, r.text
        data = r.json()
        assert data["is_suggestion"] is False

    def test_8_health_score_still_200(self, s, ctx):
        r = s.get(f"{API}/health-score")
        assert r.status_code == 200
        assert "score" in r.json()

    def test_9_cleanup(self, s, ctx):
        for tid in ctx.get("task_ids", []):
            s.delete(f"{API}/tasks/{tid}")
        aid = ctx.get("appliance_id")
        if aid:
            s.delete(f"{API}/appliances/{aid}")


# ======================================================================
# Regression tests
# ======================================================================
class TestRegression:
    def test_get_tasks_has_new_fields(self, s):
        r = s.get(f"{API}/tasks")
        assert r.status_code == 200
        tasks = r.json()
        assert len(tasks) > 0
        # Verify new fields present on tasks. Legacy docs pre-iter26/27 may not
        # have these fields serialized (they use $set on write, not $default).
        # Report per-task field presence for informational purposes.
        missing = {"is_suggestion": 0, "postpone_count": 0, "last_postponed_at": 0}
        for t in tasks:
            for f in list(missing.keys()):
                if f not in t:
                    missing[f] += 1
        total = len(tasks)
        # At least one task should include each field (postpone endpoint test set them on task[0])
        for f, m in missing.items():
            print(f"  regression: {f} missing on {m}/{total} tasks")
        # Only fail if ALL tasks lack a field (regression). New tasks created here should have them.
        assert missing["is_suggestion"] < total, "is_suggestion missing from ALL tasks (regression)"
        assert missing["postpone_count"] < total, "postpone_count missing from ALL tasks (regression)"

    def test_onboarding_apply_fresh_no_past_due(self, s):
        payload = {
            "house_profile": "balanced",
            "daily_time_budget_min": 25,
            "household_size": 2,
            "room_counts": {"kitchen": 1, "bathroom": 1, "bedroom": 1, "living_room": 1},
            "appliance_keys": ["washer"],
            "pet_counts": {"cats": 0, "dogs": 0},
        }
        r = s.post(f"{API}/onboarding/apply", json=payload)
        assert r.status_code == 200, r.text

        r = s.get(f"{API}/tasks")
        tasks = r.json()
        now = datetime.now(timezone.utc)
        for t in tasks:
            nd = datetime.fromisoformat(t["next_due"].replace("Z", "+00:00"))
            assert nd >= now - timedelta(minutes=1), f"task {t['id']} next_due in the past: {nd}"
            # Seeded tasks should NOT be flagged as suggestions
            assert t.get("is_suggestion") is False or t.get("is_suggestion") is None, \
                f"seeded task should not be is_suggestion: {t['id']}"

    def test_completion_still_advances(self, s):
        r = s.get(f"{API}/tasks")
        task = r.json()[0]
        tid = task["id"]
        prev_nd = datetime.fromisoformat(task["next_due"].replace("Z", "+00:00"))
        r = s.post(f"{API}/completions", json={"task_id": tid})
        assert r.status_code == 200
        r = s.get(f"{API}/tasks")
        t = next(x for x in r.json() if x["id"] == tid)
        new_nd = datetime.fromisoformat(t["next_due"].replace("Z", "+00:00"))
        assert new_nd >= prev_nd
