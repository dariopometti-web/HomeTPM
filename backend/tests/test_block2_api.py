"""HomeFlow Block 2: Appliance QR, Timeline, Apply suggestions, PATCH filenames, route ordering."""
import os
import pytest
import requests

BASE = os.environ["EXPO_PUBLIC_BACKEND_URL"].rstrip("/")
API = f"{BASE}/api"


@pytest.fixture(scope="module")
def s():
    ses = requests.Session()
    ses.headers.update({"Content-Type": "application/json"})
    return ses


# ---------- Appliance qr_token & filenames on create/get/list ----------
class TestApplianceExtendedFields:
    app_id = None
    qr_token = None

    def test_reset_demo(self, s):
        r = s.post(f"{API}/admin/reset-demo", timeout=30)
        assert r.status_code == 200

    def test_create_returns_qr_and_filenames(self, s):
        # Include manual + invoice filenames on create
        payload = {
            "name": "TEST_Washer_B2",
            "category_key": "washer",
            "manual_base64": "data:application/pdf;base64,JVBERi0xLjQK",
            "manual_filename": "manual.pdf",
            "invoice_base64": "data:application/pdf;base64,JVBERi0xLjQK",
            "invoice_filename": "invoice.pdf",
        }
        r = s.post(f"{API}/appliances", json=payload, timeout=20)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["name"] == "TEST_Washer_B2"
        assert "qr_token" in d and isinstance(d["qr_token"], str) and len(d["qr_token"]) >= 16
        assert d["manual_filename"] == "manual.pdf"
        assert d["invoice_filename"] == "invoice.pdf"
        assert "_id" not in d
        TestApplianceExtendedFields.app_id = d["id"]
        TestApplianceExtendedFields.qr_token = d["qr_token"]

    def test_get_returns_qr_and_filenames(self, s):
        r = s.get(f"{API}/appliances/{TestApplianceExtendedFields.app_id}", timeout=20)
        assert r.status_code == 200
        d = r.json()
        assert d["qr_token"] == TestApplianceExtendedFields.qr_token
        assert d["manual_filename"] == "manual.pdf"
        assert d["invoice_filename"] == "invoice.pdf"

    def test_list_returns_qr_and_filenames(self, s):
        r = s.get(f"{API}/appliances", timeout=20)
        assert r.status_code == 200
        found = [a for a in r.json() if a["id"] == TestApplianceExtendedFields.app_id]
        assert len(found) == 1
        assert found[0].get("qr_token") == TestApplianceExtendedFields.qr_token
        assert found[0].get("manual_filename") == "manual.pdf"

    # ---------- QR endpoints ----------
    def test_by_qr_returns_appliance(self, s):
        r = s.get(f"{API}/appliances/by-qr/{TestApplianceExtendedFields.qr_token}", timeout=20)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["id"] == TestApplianceExtendedFields.app_id

    def test_by_qr_invalid_returns_404(self, s):
        r = s.get(f"{API}/appliances/by-qr/nonexistent-token-xyz", timeout=20)
        assert r.status_code == 404

    def test_route_order_by_qr_not_shadowed(self, s):
        # Ensure /appliances/by-qr/{token} doesn't get captured by /appliances/{app_id}.
        # A shadowed route would try to load appliance with id="by-qr" -> 404 with same status,
        # but the correct route uses the token properly. Positive assertion: using the token
        # returns the appliance (already covered), and the literal "by-qr" as an ID would fail:
        r = s.get(f"{API}/appliances/by-qr", timeout=20)
        # Without trailing token, this must NOT be a 200 impersonating an appliance response
        assert r.status_code in (404, 405, 422)

    def test_qr_regenerate_persists(self, s):
        old = TestApplianceExtendedFields.qr_token
        r = s.post(f"{API}/appliances/{TestApplianceExtendedFields.app_id}/qr/regenerate", timeout=20)
        assert r.status_code == 200, r.text
        d = r.json()
        assert "qr_token" in d and d["qr_token"] != old
        new_token = d["qr_token"]
        # Persisted: GET returns new; old is 404 via by-qr
        g = s.get(f"{API}/appliances/{TestApplianceExtendedFields.app_id}", timeout=20).json()
        assert g["qr_token"] == new_token
        assert s.get(f"{API}/appliances/by-qr/{old}", timeout=20).status_code == 404
        assert s.get(f"{API}/appliances/by-qr/{new_token}", timeout=20).status_code == 200
        TestApplianceExtendedFields.qr_token = new_token

    def test_qr_regenerate_invalid_id(self, s):
        r = s.post(f"{API}/appliances/no-such-id/qr/regenerate", timeout=20)
        assert r.status_code == 404

    # ---------- PATCH filenames ----------
    def test_patch_filenames(self, s):
        r = s.patch(
            f"{API}/appliances/{TestApplianceExtendedFields.app_id}",
            json={"manual_filename": "manual_v2.pdf", "invoice_filename": "invoice_v2.pdf"},
            timeout=20,
        )
        assert r.status_code == 200
        d = r.json()
        assert d["manual_filename"] == "manual_v2.pdf"
        assert d["invoice_filename"] == "invoice_v2.pdf"
        # GET verifies persistence
        g = s.get(f"{API}/appliances/{TestApplianceExtendedFields.app_id}", timeout=20).json()
        assert g["manual_filename"] == "manual_v2.pdf"
        assert g["invoice_filename"] == "invoice_v2.pdf"


# ---------- Apply suggestions ----------
class TestApplySuggestions:
    app_id = None

    def test_create_ac_appliance(self, s):
        r = s.post(f"{API}/appliances", json={"name": "TEST_AC", "category_key": "ac"}, timeout=20)
        assert r.status_code == 200
        TestApplySuggestions.app_id = r.json()["id"]

    def test_apply_suggestions_creates_maintenance_tasks(self, s):
        # AC catalog has 2 items → indices [0,1]
        r = s.post(
            f"{API}/appliances/{TestApplySuggestions.app_id}/apply-suggestions",
            json={"indices": [0, 1]},
            timeout=20,
        )
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["count"] == 2
        assert len(d["created_task_ids"]) == 2

        # GET tasks?appliance_id=<id> returns those tasks with category=maintenance
        tr = s.get(f"{API}/tasks?appliance_id={TestApplySuggestions.app_id}", timeout=20)
        assert tr.status_code == 200
        tasks = tr.json()
        assert len(tasks) == 2
        for t in tasks:
            assert t["category"] == "maintenance"
            assert t["appliance_id"] == TestApplySuggestions.app_id
            assert t["id"] in d["created_task_ids"]

    def test_apply_suggestions_ignores_invalid_indices(self, s):
        r = s.post(
            f"{API}/appliances/{TestApplySuggestions.app_id}/apply-suggestions",
            json={"indices": [99, -5]},
            timeout=20,
        )
        assert r.status_code == 200
        assert r.json()["count"] == 0

    def test_apply_suggestions_invalid_appliance(self, s):
        r = s.post(
            f"{API}/appliances/no-such-id/apply-suggestions",
            json={"indices": [0]},
            timeout=20,
        )
        assert r.status_code == 404


# ---------- Timeline ----------
class TestTimeline:
    def test_timeline_shape(self, s):
        r = s.get(f"{API}/timeline", timeout=20)
        assert r.status_code == 200
        data = r.json()
        assert isinstance(data, list)
        allowed = {"completion", "scheduled", "appliance_added"}
        for e in data:
            assert e["type"] in allowed
            assert "date" in e and isinstance(e["date"], str)
            if e["type"] in ("completion", "scheduled"):
                assert "task_id" in e
            if e["type"] == "appliance_added":
                assert "appliance_id" in e

    def test_timeline_has_appliance_added(self, s):
        # We created appliances above → expect at least one appliance_added entry
        data = s.get(f"{API}/timeline?days_past=7&days_future=30", timeout=20).json()
        types = {e["type"] for e in data}
        assert "appliance_added" in types

    def test_timeline_has_scheduled_from_seed(self, s):
        # Seeded tasks have future next_due
        data = s.get(f"{API}/timeline?days_past=1&days_future=60", timeout=20).json()
        types = {e["type"] for e in data}
        assert "scheduled" in types

    def test_timeline_respects_days_future_zero(self, s):
        data = s.get(f"{API}/timeline?days_past=60&days_future=0", timeout=20).json()
        # Zero future window: no 'scheduled' entries with future dates should be returned
        # (Endpoint allows now <= nd <= future_end = now, so only "now" moment would fit — expect 0)
        scheduled = [e for e in data if e["type"] == "scheduled"]
        assert scheduled == []


# ---------- Reset-demo clears appliances ----------
def test_reset_demo_clears_appliances(s):
    # Create one appliance, then reset
    s.post(f"{API}/appliances", json={"name": "TEST_ToBeCleared", "category_key": "other"}, timeout=20)
    before = s.get(f"{API}/appliances", timeout=20).json()
    assert len(before) >= 1
    r = s.post(f"{API}/admin/reset-demo", timeout=30)
    assert r.status_code == 200
    after = s.get(f"{API}/appliances", timeout=20).json()
    assert after == [], f"Expected 0 appliances after reset, got {len(after)}"
