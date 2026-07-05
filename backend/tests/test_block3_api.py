"""Block 3 backend regression + AI tips error handling."""
import os
import re
import pytest
import requests

BASE_URL = os.environ.get('EXPO_PUBLIC_BACKEND_URL', 'https://homeflow-pro.preview.emergentagent.com').rstrip('/')
API = f"{BASE_URL}/api"


@pytest.fixture(scope="module")
def client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    return s


@pytest.fixture(scope="module")
def seeded(client):
    # Ensure demo data
    client.post(f"{API}/admin/reset-demo", timeout=30)
    return True


# ---------- Regression on existing endpoints ----------
def test_dashboard(client, seeded):
    r = client.get(f"{API}/dashboard", timeout=15)
    assert r.status_code == 200
    d = r.json()
    assert "counts" in d and "health_score" in d
    for k in ("today", "upcoming", "overdue", "total_tasks", "completed_last_7_days"):
        assert k in d["counts"], f"missing counts.{k}"
    assert isinstance(d["health_score"], int)


def test_tasks_list(client, seeded):
    r = client.get(f"{API}/tasks", timeout=15)
    assert r.status_code == 200
    ts = r.json()
    assert isinstance(ts, list) and len(ts) >= 5
    # keys should be present on seeded tasks
    keys = {t.get("key") for t in ts}
    assert "mop_floors" in keys


def test_appliances_list(client, seeded):
    r = client.get(f"{API}/appliances", timeout=15)
    assert r.status_code == 200
    assert isinstance(r.json(), list)


def test_timeline(client, seeded):
    r = client.get(f"{API}/timeline", timeout=15)
    assert r.status_code == 200
    assert isinstance(r.json(), list)


def test_health_score(client, seeded):
    r = client.get(f"{API}/health-score", timeout=15)
    assert r.status_code == 200
    d = r.json()
    assert "score" in d and "breakdown" in d
    for k in ("cleaning", "maintenance", "consistency"):
        assert k in d["breakdown"], f"missing breakdown.{k}"


# ---------- Completion with photo_base64 round-trip ----------
def test_completion_photo_roundtrip(client, seeded):
    tasks = client.get(f"{API}/tasks", timeout=15).json()
    task_id = tasks[0]["id"]

    tiny_jpeg = (
        "data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsL"
        "DBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwh"
    )
    payload = {"task_id": task_id, "photo_base64": tiny_jpeg, "completed_steps": []}
    r = client.post(f"{API}/completions", json=payload, timeout=15)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["task_id"] == task_id
    assert body["photo_base64"] == tiny_jpeg

    # Verify via GET
    r2 = client.get(f"{API}/completions", params={"task_id": task_id}, timeout=15)
    assert r2.status_code == 200
    comps = r2.json()
    assert any(c.get("photo_base64") == tiny_jpeg for c in comps), "photo did not round-trip"


# ---------- QR regenerate ----------
def test_qr_regenerate(client, seeded):
    # Create an appliance for the test
    payload = {"name": "TEST_QR Fridge", "category_key": "fridge"}
    r = client.post(f"{API}/appliances", json=payload, timeout=15)
    assert r.status_code == 200, r.text
    a = r.json()
    app_id = a["id"]
    old_token = a["qr_token"]
    assert re.fullmatch(r"[0-9a-f]{32}", old_token)

    r2 = client.post(f"{API}/appliances/{app_id}/qr/regenerate", timeout=15)
    assert r2.status_code == 200
    new_token = r2.json()["qr_token"]
    assert re.fullmatch(r"[0-9a-f]{32}", new_token)
    assert new_token != old_token

    # GET reflects new token
    r3 = client.get(f"{API}/appliances/{app_id}", timeout=15)
    assert r3.status_code == 200
    assert r3.json()["qr_token"] == new_token

    # cleanup
    client.delete(f"{API}/appliances/{app_id}", timeout=15)


# ---------- AI tips new error handling ----------
def test_ai_tips_error_handling(client, seeded):
    """
    The Emergent Universal Key is likely exhausted in this env: expected 402.
    Accepted outcomes:
      - 200 with correct JSON schema (budget available)
      - 402 detail=budget_exhausted (expected happy path)
      - 401 detail=ai_key_invalid
      - 503 detail=ai_unavailable
    """
    payload = {"task_name": "Mop floors", "language": "it"}
    r = client.post(f"{API}/ai/tips", json=payload, timeout=60)
    assert r.status_code in (200, 401, 402, 503), f"unexpected {r.status_code}: {r.text}"

    if r.status_code == 200:
        d = r.json()
        for k in ("detergent", "equipment", "estimated_time", "tips", "mistakes"):
            assert k in d, f"missing {k}"
        assert isinstance(d["tips"], list)
        assert isinstance(d["mistakes"], list)
    else:
        detail = str(r.json().get("detail", "")).lower()
        if r.status_code == 402:
            assert detail == "budget_exhausted", f"expected budget_exhausted got {detail}"
        elif r.status_code == 401:
            assert detail == "ai_key_invalid"
        elif r.status_code == 503:
            assert detail == "ai_unavailable"


def test_ai_tips_with_task_id(client, seeded):
    tasks = client.get(f"{API}/tasks", timeout=15).json()
    tid = tasks[0]["id"]
    r = client.post(f"{API}/ai/tips", json={"task_id": tid, "language": "en"}, timeout=60)
    assert r.status_code in (200, 401, 402, 503)
    if r.status_code >= 400:
        detail = str(r.json().get("detail", "")).lower()
        assert detail in ("budget_exhausted", "ai_key_invalid", "ai_unavailable"), f"unexpected detail {detail}"
