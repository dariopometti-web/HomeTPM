"""Iteration 31 backend tests — home_features feature gate + Health Score v4
+ room rename i18n preservation + plan regeneration behavior.

Run:
  pytest /app/backend/tests/test_iter31_home_features.py -v \\
    --junitxml=/app/test_reports/pytest/iter31.xml
"""
import os
from datetime import datetime, timedelta, timezone

import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL") or os.environ.get("EXPO_BACKEND_URL")
assert BASE_URL, "EXPO_PUBLIC_BACKEND_URL missing in env"
BASE_URL = BASE_URL.rstrip("/")
API = f"{BASE_URL}/api"

FEATURE_GATED_KEYS = {
    "water_plants_terrace",
    "water_plants_balcony",
    "water_garden",
    "trim_hedges",
    "clean_terrace_furniture",
    "check_car_tools",
    # UI-mentioned but currently not in ROOM_TASK_PRESETS (verifying absence):
    "wash_curtains",
    "wash_sofa_covers",
    "clean_lampshades",
}

ALL_ROOMS = ["kitchen", "bathroom", "bedroom", "living_room",
             "balcony", "garden", "garage", "terrace"]


@pytest.fixture
def s():
    sess = requests.Session()
    sess.headers.update({"Content-Type": "application/json"})
    return sess


def _apply(sess, features):
    payload = {
        "house_profile": "balanced",
        "daily_pace": "steady",
        "robot_type": "none",
        "household_size": 1,
        "has_pets": False,
        "pet_counts": {"cats": 0, "dogs": 0},
        "room_counts": {k: 1 for k in ALL_ROOMS},
        "appliance_keys": [],
        "home_features": features,
        "location": {"city": "Milan", "country": "IT"},
    }
    r = sess.post(f"{API}/onboarding/apply", json=payload, timeout=30)
    assert r.status_code == 200, f"onboarding/apply failed: {r.status_code} {r.text[:200]}"
    return r.json()


def _tasks(sess):
    r = sess.get(f"{API}/tasks", timeout=20)
    assert r.status_code == 200
    return r.json()


def _prefs(sess):
    r = sess.get(f"{API}/preferences", timeout=20)
    assert r.status_code == 200
    return r.json()


# ---------------------------------------------------------------------------
# 1. Empty home_features → no feature-gated tasks
# ---------------------------------------------------------------------------
class TestOnboardingEmptyFeatures:
    def test_no_feature_gated_tasks(self, s):
        _apply(s, [])
        tasks = _tasks(s)
        keys = {t.get("key") for t in tasks}
        leaked = FEATURE_GATED_KEYS & keys
        assert not leaked, f"Feature-gated tasks leaked with empty features: {leaked}"

    def test_prefs_home_features_empty(self, s):
        prefs = _prefs(s)
        assert prefs.get("home_features") == [], f"Expected home_features==[] got {prefs.get('home_features')}"

    def test_sweep_terrace_present(self, s):
        """Terrace room still gets its non-gated task."""
        tasks = _tasks(s)
        keys = {t.get("key") for t in tasks}
        assert "sweep_terrace" in keys, "sweep_terrace should be generated regardless of features"


# ---------------------------------------------------------------------------
# 2. home_features enable feature-gated presets, marked as optional
# ---------------------------------------------------------------------------
class TestOnboardingWithFeatures:
    FEATURES = ["plants", "hedges", "car", "outdoor_furniture"]

    def test_all_gated_tasks_generated(self, s):
        _apply(s, self.FEATURES)
        tasks = _tasks(s)
        keys_seen = {t.get("key") for t in tasks}
        expected = {
            "water_plants_terrace",  # plants + terrace room
            "water_plants_balcony",  # plants + balcony room
            "water_garden",          # plants + garden room
            "trim_hedges",           # hedges + garden room
            "clean_terrace_furniture",  # outdoor_furniture + terrace room
            "check_car_tools",       # car + garage room
        }
        missing = expected - keys_seen
        assert not missing, f"Missing feature-gated tasks: {missing}"

    def test_gated_tasks_marked_optional(self, s):
        tasks = _tasks(s)
        expected_optional = {
            "water_plants_terrace", "water_plants_balcony", "water_garden",
            "trim_hedges", "clean_terrace_furniture", "check_car_tools",
        }
        by_key = {t.get("key"): t for t in tasks if t.get("key") in expected_optional}
        for k in expected_optional:
            assert k in by_key, f"missing {k}"
            assert by_key[k].get("impact") == "optional", (
                f"{k} expected impact=optional got {by_key[k].get('impact')}"
            )
            reqs = by_key[k].get("requires") or []
            assert isinstance(reqs, list) and len(reqs) > 0, f"{k} missing requires: {reqs}"

    def test_prefs_reflects_features(self, s):
        prefs = _prefs(s)
        assert set(prefs.get("home_features") or []) == set(self.FEATURES)


# ---------------------------------------------------------------------------
# 3. Implicit feature grant from appliance_keys
# ---------------------------------------------------------------------------
class TestApplianceImplicitFeature:
    def test_appliance_grants_feature_no_crash(self, s):
        """barbecue not in MAINTENANCE_SUGGESTIONS but should not crash;
        fireplace / pool_pump likewise implicitly grant the feature.
        Verify at minimum the onboarding call succeeds with these keys."""
        payload = {
            "house_profile": "balanced",
            "daily_pace": "steady",
            "robot_type": "none",
            "household_size": 1,
            "has_pets": False,
            "pet_counts": {"cats": 0, "dogs": 0},
            "room_counts": {k: 1 for k in ALL_ROOMS},
            "appliance_keys": ["barbecue", "fireplace", "pool_pump"],
            "home_features": [],
            "location": {"city": "Milan", "country": "IT"},
        }
        r = s.post(f"{API}/onboarding/apply", json=payload, timeout=30)
        assert r.status_code == 200, f"apply failed: {r.status_code} {r.text[:200]}"
        prefs = _prefs(s)
        # Declared home_features stays empty (implicit grant is at compute time)
        assert prefs.get("home_features") == []


# ---------------------------------------------------------------------------
# 4. POST /rooms respects feature gate
# ---------------------------------------------------------------------------
class TestPostRoomsFeatureGate:
    def _reset(self, sess, features):
        _apply(sess, features)
        # Delete any existing terrace room so we can create a fresh one.
        rooms = sess.get(f"{API}/rooms", timeout=20).json()
        for r in rooms:
            if r.get("key") == "terrace":
                sess.delete(f"{API}/rooms/{r['id']}", timeout=20)

    def test_terrace_without_features(self, s):
        self._reset(s, [])
        r = s.post(f"{API}/rooms", json={"name": "Terrazza", "key": "terrace",
                                        "icon": "sunny-outline", "color": "#FFCC00"}, timeout=20)
        assert r.status_code in (200, 201), r.text
        room = r.json()
        # Fetch tasks for the new room
        tasks = s.get(f"{API}/tasks", params={"room_id": room["id"]}, timeout=20).json()
        keys = {t.get("key") for t in tasks}
        assert "water_plants_terrace" not in keys
        assert "clean_terrace_furniture" not in keys
        assert "sweep_terrace" in keys
        assert len(tasks) == 1, f"Expected 1 task on terrace with no features, got {len(tasks)}: {keys}"

    def test_terrace_with_features(self, s):
        self._reset(s, ["plants", "outdoor_furniture"])
        r = s.post(f"{API}/rooms", json={"name": "Terrazza", "key": "terrace",
                                        "icon": "sunny-outline", "color": "#FFCC00"}, timeout=20)
        assert r.status_code in (200, 201), r.text
        room = r.json()
        tasks = s.get(f"{API}/tasks", params={"room_id": room["id"]}, timeout=20).json()
        keys = {t.get("key") for t in tasks}
        assert {"sweep_terrace", "clean_terrace_furniture", "water_plants_terrace"} <= keys, (
            f"Expected 3 preset tasks on terrace with plants+outdoor_furniture, got {keys}"
        )
        assert len(tasks) == 3, f"Expected exactly 3 tasks, got {len(tasks)}: {keys}"


# ---------------------------------------------------------------------------
# 5. Health Score v4 — fresh user
# ---------------------------------------------------------------------------
class TestHealthScoreV4Fresh:
    def test_fresh_user_score_100(self, s):
        _apply(s, [])
        r = s.get(f"{API}/health-score", timeout=20)
        assert r.status_code == 200
        hs = r.json()
        assert hs.get("version") == "v4", f"version {hs.get('version')}"
        assert hs.get("score") == 100, f"Expected 100, got {hs.get('score')} — hs={hs}"
        assert hs["breakdown"]["optional"]["excluded_from_score"] is True
        assert hs["breakdown"]["core"]["overdue"] == 0


# ---------------------------------------------------------------------------
# 6. Health Score v4 — grace curve
# ---------------------------------------------------------------------------
class TestHealthScoreV4GraceCurve:
    def _core_task_ids(self, sess):
        tasks = _tasks(sess)
        return [t for t in tasks if t.get("impact", "core") == "core"]

    def _set_next_due(self, sess, task_id, days_overdue):
        now = datetime.now(timezone.utc)
        new_dt = (now - timedelta(days=days_overdue)).isoformat().replace("+00:00", "Z")
        r = sess.patch(f"{API}/tasks/{task_id}", json={"next_due": new_dt}, timeout=20)
        assert r.status_code == 200, f"patch task failed: {r.status_code} {r.text[:200]}"

    def test_grace_curve_progression(self, s):
        _apply(s, [])
        core = self._core_task_ids(s)
        assert len(core) >= 8, f"Need at least 8 core tasks for grace test, got {len(core)}"

        # 1 core, 1d overdue → 99 or 100
        self._set_next_due(s, core[0]["id"], 1)
        hs1 = s.get(f"{API}/health-score", timeout=20).json()
        assert hs1["score"] in (99, 100), f"1d overdue → score {hs1['score']} (breakdown={hs1['breakdown']['core']})"

        # + 2 more core, 3d overdue → ≥ 96
        self._set_next_due(s, core[1]["id"], 3)
        self._set_next_due(s, core[2]["id"], 3)
        hs2 = s.get(f"{API}/health-score", timeout=20).json()
        assert hs2["score"] >= 96, f"3 overdue (1+3+3d) → score {hs2['score']} < 96"

        # + 5 more core, 7d overdue → 76-82 window
        for t in core[3:8]:
            self._set_next_due(s, t["id"], 7)
        hs3 = s.get(f"{API}/health-score", timeout=20).json()
        assert 70 <= hs3["score"] <= 85, (
            f"8 overdue (1+3+3+7*5) → score {hs3['score']} outside 70..85. hs={hs3['breakdown']['core']}"
        )
        assert hs3["score"] >= 40, "Floor 40 broken"


# ---------------------------------------------------------------------------
# 7. Optional tasks excluded from Health Score even when overdue
# ---------------------------------------------------------------------------
class TestHealthScoreOptionalExclusion:
    def test_optional_overdue_does_not_drop_score(self, s):
        # onboard with plants → 3 optional plants tasks (garden, terrace, balcony)
        _apply(s, ["plants", "outdoor_furniture", "car"])
        tasks = _tasks(s)
        optional = [t for t in tasks if t.get("impact") == "optional"]
        assert len(optional) >= 5, f"Expected ≥5 optional tasks, got {len(optional)}"

        baseline = s.get(f"{API}/health-score", timeout=20).json()
        base_score = baseline["score"]

        # Push 5 optional tasks 15 days into the past
        now = datetime.now(timezone.utc)
        stale = (now - timedelta(days=15)).isoformat().replace("+00:00", "Z")
        for t in optional[:5]:
            r = s.patch(f"{API}/tasks/{t['id']}", json={"next_due": stale}, timeout=20)
            assert r.status_code == 200

        after = s.get(f"{API}/health-score", timeout=20).json()
        assert after["breakdown"]["core"]["overdue"] == 0, (
            f"core.overdue should stay 0, got {after['breakdown']['core']}"
        )
        assert after["score"] == base_score, (
            f"Score changed from {base_score} to {after['score']} despite only optional overdue"
        )


# ---------------------------------------------------------------------------
# 8. Plan regenerate preserves manual tasks + respects feature gate
# ---------------------------------------------------------------------------
class TestPlanRegenerate:
    def test_regenerate_preserves_manual_and_gates(self, s):
        # Start with features
        _apply(s, ["plants", "hedges", "car", "outdoor_furniture"])
        # Create a manual task
        manual_payload = {
            "name": "TEST_manual_task_iter31",
            "recurrence": {"frequency": "weekly", "interval": 1},
            "estimated_duration_min": 5,
            "category": "cleaning",
        }
        r_manual = s.post(f"{API}/tasks", json=manual_payload, timeout=20)
        assert r_manual.status_code == 200, r_manual.text
        manual_id = r_manual.json()["id"]

        # Downgrade features → no plants/hedges/car/outdoor_furniture tasks after regen
        r_pref = s.put(f"{API}/preferences", json={"home_features": []}, timeout=20)
        assert r_pref.status_code == 200
        assert r_pref.json().get("home_features") == []

        r_regen = s.post(f"{API}/plan/regenerate", timeout=30)
        assert r_regen.status_code == 200, r_regen.text
        result = r_regen.json()
        for key in ("deleted_auto", "preserved_manual", "total_tasks_created"):
            assert key in result, f"missing {key} in response: {result}"
        assert result["preserved_manual"] >= 1

        # Manual task must still exist
        after = _tasks(s)
        keys = {t.get("key") for t in after}
        ids = {t.get("id") for t in after}
        assert manual_id in ids, "Manual task lost after regenerate"
        # Feature-gated tasks all gone
        for gated in {"water_plants_terrace", "water_plants_balcony",
                      "water_garden", "trim_hedges", "clean_terrace_furniture",
                      "check_car_tools"}:
            assert gated not in keys, f"{gated} should be removed after features cleared"


# ---------------------------------------------------------------------------
# 9. PUT /preferences home_features round-trip
# ---------------------------------------------------------------------------
class TestPreferencesHomeFeatures:
    def test_put_and_get_home_features(self, s):
        _apply(s, [])
        r = s.put(f"{API}/preferences", json={"home_features": ["plants"]}, timeout=20)
        assert r.status_code == 200
        assert r.json().get("home_features") == ["plants"]
        prefs = _prefs(s)
        assert prefs.get("home_features") == ["plants"]


# ---------------------------------------------------------------------------
# 10. Room rename preserves key + sets custom_name
# ---------------------------------------------------------------------------
class TestRoomRename:
    def _bathroom_id(self, sess):
        rooms = sess.get(f"{API}/rooms", timeout=20).json()
        for r in rooms:
            if r.get("key") == "bathroom":
                return r
        return None

    def test_rename_sets_custom_name_keeps_key(self, s):
        _apply(s, [])
        room = self._bathroom_id(s)
        assert room is not None
        r = s.patch(f"{API}/rooms/{room['id']}",
                    json={"name": "Bagno Padronale"}, timeout=20)
        assert r.status_code == 200, r.text
        updated = r.json()
        assert updated.get("key") == "bathroom", f"key dropped: {updated}"
        assert updated.get("custom_name") == "Bagno Padronale", f"custom_name missing: {updated}"

    def test_rename_to_same_name_no_custom_name(self, s):
        _apply(s, [])
        room = self._bathroom_id(s)
        assert room is not None
        current_name = room.get("name") or "Bathroom"
        r = s.patch(f"{API}/rooms/{room['id']}",
                    json={"name": current_name}, timeout=20)
        assert r.status_code == 200, r.text
        updated = r.json()
        assert updated.get("key") == "bathroom"
        assert not updated.get("custom_name"), (
            f"custom_name should NOT be set when new name equals localized name; got {updated}"
        )
