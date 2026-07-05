"""Tests for i18n `key` field on seeded tasks, checklist items, and maintenance suggestions.

Iteration 4 focus:
- Task model has `key` field
- Seeded tasks all have well-known keys
- Seeded checklist items have keys
- apply-suggestions creates tasks with key='maintenance.<name_key>' and
  checklist item keys 'maintenance.<name_key>.step_<idx>'
- reset-demo re-seeds tasks WITH the keys
- User-created task via POST /api/tasks with no key still works (key is None)
"""
import os
import pytest
import requests

BASE = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "https://homeflow-pro.preview.emergentagent.com").rstrip("/")
API = f"{BASE}/api"

EXPECTED_TASK_KEYS = {
    "vacuum_living_room",
    "mop_floors",
    "deep_clean_bathroom",
    "change_bed_sheets",
    "clean_windows",
    "replace_hvac_filter",
    "wipe_kitchen_counters",
}


@pytest.fixture(scope="module")
def s():
    ses = requests.Session()
    ses.headers.update({"Content-Type": "application/json"})
    # Ensure clean seed
    ses.post(f"{API}/admin/reset-demo", timeout=30)
    return ses


# --- Seeded tasks carry i18n keys ---
def test_all_seeded_tasks_have_expected_keys(s):
    r = s.get(f"{API}/tasks", timeout=20)
    assert r.status_code == 200
    tasks = r.json()
    keys = {t.get("key") for t in tasks if t.get("key")}
    missing = EXPECTED_TASK_KEYS - keys
    assert not missing, f"Missing task keys in seed: {missing}"


def test_seeded_checklist_items_have_keys(s):
    r = s.get(f"{API}/tasks", timeout=20)
    assert r.status_code == 200
    tasks = r.json()
    # For every seeded task (has key), every checklist item must have a key
    for t in tasks:
        if not t.get("key"):
            continue
        cl = t.get("checklist", [])
        assert cl, f"Task '{t['key']}' has no checklist"
        for item in cl:
            assert item.get("key"), (
                f"Checklist item missing 'key' on task '{t['key']}': {item}"
            )


# --- User-created task has key=None ---
def test_user_created_task_has_null_key(s):
    payload = {
        "name": "TEST_UserTask_no_key",
        "frequency_label": "Weekly",
        "recurrence": {"frequency": "weekly", "interval": 1},
        "checklist": [{"label": "step a", "mandatory": True}],
    }
    r = s.post(f"{API}/tasks", json=payload, timeout=20)
    assert r.status_code == 200, r.text
    d = r.json()
    assert d.get("key") in (None, ""), f"Expected key None, got {d.get('key')!r}"
    # Checklist item must not fabricate a key either
    assert d["checklist"][0].get("key") in (None, "")
    # cleanup
    s.delete(f"{API}/tasks/{d['id']}", timeout=10)


# --- Apply-suggestions produces maintenance.<name_key> convention ---
def test_apply_suggestions_task_and_checklist_keys(s):
    # Create a washer appliance (has multiple maintenance suggestions)
    r = s.post(f"{API}/appliances", json={"name": "TEST_Washer_key", "category_key": "washer"}, timeout=20)
    assert r.status_code == 200
    app_id = r.json()["id"]

    # Load catalog to know expected name_keys
    cat = s.get(f"{API}/maintenance-suggestions/washer", timeout=20).json()
    catalog = cat["suggestions"]
    assert len(catalog) >= 2

    apply = s.post(
        f"{API}/appliances/{app_id}/apply-suggestions",
        json={"indices": list(range(len(catalog)))},
        timeout=20,
    )
    assert apply.status_code == 200, apply.text
    created_ids = apply.json()["created_task_ids"]
    assert len(created_ids) == len(catalog)

    # Fetch created tasks and check keys
    tasks = s.get(f"{API}/tasks", params={"appliance_id": app_id}, timeout=20).json()
    got_task_keys = sorted(t.get("key") for t in tasks)
    expected_task_keys = sorted(f"maintenance.{c['name_key']}" for c in catalog)
    assert got_task_keys == expected_task_keys, (
        f"Task key mismatch. got={got_task_keys}, expected={expected_task_keys}"
    )

    # For each task, checklist item keys should be maintenance.<name_key>.step_<i>
    by_key = {t["key"]: t for t in tasks}
    for c in catalog:
        nk = f"maintenance.{c['name_key']}"
        t = by_key[nk]
        for i, item in enumerate(t["checklist"]):
            expected = f"{nk}.step_{i}"
            assert item.get("key") == expected, (
                f"Bad checklist key on {nk}[{i}]: got {item.get('key')!r} expected {expected!r}"
            )

    # cleanup
    s.delete(f"{API}/appliances/{app_id}", timeout=10)
    for tid in created_ids:
        s.delete(f"{API}/tasks/{tid}", timeout=10)


# --- reset-demo re-seeds tasks WITH keys ---
def test_reset_demo_reseeds_with_keys(s):
    r = s.post(f"{API}/admin/reset-demo", timeout=30)
    assert r.status_code == 200
    tasks = s.get(f"{API}/tasks", timeout=20).json()
    seeded_keys = {t.get("key") for t in tasks if t.get("key")}
    missing = EXPECTED_TASK_KEYS - seeded_keys
    assert not missing, f"After reset-demo, missing seeded keys: {missing}"


# --- HomeFlow.tasks() query filter regression (object form) ---
def test_tasks_filter_by_room_and_category(s):
    rooms = s.get(f"{API}/rooms", timeout=20).json()
    bath = next((x for x in rooms if x["name"] == "Bathroom"), None)
    assert bath, "Bathroom room missing"
    r = s.get(f"{API}/tasks", params={"room_id": bath["id"], "category": "cleaning"}, timeout=20)
    assert r.status_code == 200
    tasks = r.json()
    assert len(tasks) >= 1
    for t in tasks:
        assert t["room_id"] == bath["id"]
        assert t["category"] == "cleaning"
    # 'deep_clean_bathroom' key expected here
    keys = {t.get("key") for t in tasks}
    assert "deep_clean_bathroom" in keys
