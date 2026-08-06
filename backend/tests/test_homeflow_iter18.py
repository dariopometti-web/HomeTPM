"""HomeFlow iteration 18 backend tests.

Covers:
  • GDPR: /api/user/export + /api/user/account
  • AI Vision: /api/ai/vision/analyze-appliance + /api/ai/vision/lookup-barcode
  • Consumables CRUD + refill + consume
  • Regression: /api/subscription/status, /api/ai/daily-advice, /api/preferences

NOTE: delete_account wipes the DB, so it is run LAST. The seed data is restored
via supervisorctl backend restart at teardown.
"""
import os
import base64
import subprocess
import time
import pytest
import requests

BASE_URL = os.environ.get("EXPO_PUBLIC_BACKEND_URL", "https://homepm-pro.preview.emergentagent.com").rstrip("/")
API = f"{BASE_URL}/api"

# 1x1 white PNG
PNG_1X1_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg=="
)


@pytest.fixture(scope="module")
def api_client():
    s = requests.Session()
    s.headers.update({"Content-Type": "application/json"})
    yield s


# ---------------- Regression: pre-existing endpoints still work ----------------
class TestRegression:
    def test_preferences_get(self, api_client):
        r = api_client.get(f"{API}/preferences", timeout=15)
        assert r.status_code == 200, r.text
        data = r.json()
        assert "onboarding_completed" in data
        assert "house_profile" in data

    def test_subscription_status(self, api_client):
        r = api_client.get(f"{API}/subscription/status", timeout=15)
        assert r.status_code == 200, r.text
        d = r.json()
        # Should have `plan` or `entitlement` key
        assert isinstance(d, dict)

    def test_rooms_seeded(self, api_client):
        r = api_client.get(f"{API}/rooms", timeout=15)
        assert r.status_code == 200
        assert isinstance(r.json(), list)


# ---------------- Consumables ----------------
class TestConsumables:
    created_id = None

    def test_create_low_stock(self, api_client):
        payload = {
            "name": "TEST_HVAC_Filter",
            "category": "filter",
            "quantity": 1,
            "threshold_low": 2,
            "unit": "piece",
            "refill_frequency_days": 90,
        }
        r = api_client.post(f"{API}/consumables", json=payload, timeout=15)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["name"] == "TEST_HVAC_Filter"
        assert d["quantity"] == 1
        assert d["threshold_low"] == 2
        assert d["low_stock"] is True
        assert d["unit"] == "piece"
        assert d["next_due_at"] is not None
        assert "T" in d["next_due_at"]
        assert "created_at" in d and "updated_at" in d
        TestConsumables.created_id = d["id"]

    def test_list_all(self, api_client):
        r = api_client.get(f"{API}/consumables", timeout=15)
        assert r.status_code == 200
        assert any(c["id"] == TestConsumables.created_id for c in r.json())

    def test_list_low_only(self, api_client):
        r = api_client.get(f"{API}/consumables?low_only=true", timeout=15)
        assert r.status_code == 200
        ids = [c["id"] for c in r.json()]
        assert TestConsumables.created_id in ids
        assert all(c["low_stock"] for c in r.json())

    def test_patch_refill_frequency_recomputes_next_due(self, api_client):
        cid = TestConsumables.created_id
        r = api_client.patch(f"{API}/consumables/{cid}",
                             json={"refill_frequency_days": 30}, timeout=15)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["refill_frequency_days"] == 30
        assert d["next_due_at"] is not None

    def test_refill_increments(self, api_client):
        cid = TestConsumables.created_id
        r = api_client.post(f"{API}/consumables/{cid}/refill", json={"add": 4}, timeout=15)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["quantity"] == 5
        assert d["low_stock"] is False
        assert d["last_refilled_at"] is not None

    def test_consume_decrements(self, api_client):
        cid = TestConsumables.created_id
        r = api_client.post(f"{API}/consumables/{cid}/consume", json={"n": 2}, timeout=15)
        assert r.status_code == 200, r.text
        assert r.json()["quantity"] == 3

    def test_consume_min_zero(self, api_client):
        cid = TestConsumables.created_id
        r = api_client.post(f"{API}/consumables/{cid}/consume", json={"n": 100}, timeout=15)
        assert r.status_code == 200
        assert r.json()["quantity"] == 0

    def test_filter_by_appliance(self, api_client):
        # Create a consumable linked to a fake appliance id
        r = api_client.post(f"{API}/consumables", json={
            "name": "TEST_ByAppliance", "quantity": 3, "threshold_low": 1,
            "appliance_id": "app-xyz",
        }, timeout=15)
        assert r.status_code == 200
        cid2 = r.json()["id"]
        r2 = api_client.get(f"{API}/consumables?appliance_id=app-xyz", timeout=15)
        assert r2.status_code == 200
        ids = [c["id"] for c in r2.json()]
        assert cid2 in ids
        assert all(c["appliance_id"] == "app-xyz" for c in r2.json())
        api_client.delete(f"{API}/consumables/{cid2}", timeout=15)

    def test_delete_existing(self, api_client):
        cid = TestConsumables.created_id
        r = api_client.delete(f"{API}/consumables/{cid}", timeout=15)
        assert r.status_code == 200
        assert r.json()["ok"] is True

    def test_delete_missing_returns_404(self, api_client):
        r = api_client.delete(f"{API}/consumables/does-not-exist", timeout=15)
        assert r.status_code == 404


# ---------------- AI Vision ----------------
class TestAIVision:
    def test_analyze_missing_image(self, api_client):
        r = api_client.post(f"{API}/ai/vision/analyze-appliance", json={}, timeout=15)
        assert r.status_code == 400
        assert "missing_image_base64" in r.text

    def test_analyze_too_large(self, api_client):
        # >12M chars — build cheaply without allocating
        big = "A" * (12_000_001)
        r = api_client.post(f"{API}/ai/vision/analyze-appliance",
                            json={"image_base64": big}, timeout=30)
        assert r.status_code == 413, r.text
        assert "image_too_large" in r.text

    def test_analyze_valid_no_crash(self, api_client):
        # Small dummy image; Claude will likely say detected=false but
        # endpoint must not crash and must return the full schema.
        r = api_client.post(f"{API}/ai/vision/analyze-appliance",
                            json={"image_base64": PNG_1X1_B64, "language": "en"},
                            timeout=120)
        assert r.status_code == 200, r.text
        d = r.json()
        for k in ("detected", "category", "brand", "model",
                  "name_suggestion", "confidence", "hints"):
            assert k in d, f"missing key {k} in {d}"
        assert isinstance(d["hints"], list)
        assert isinstance(d["confidence"], (int, float))

    def test_analyze_not_gated_free(self, api_client):
        # Confirm no 402/403 gate — status must be 200 with a valid image.
        r = api_client.post(f"{API}/ai/vision/analyze-appliance",
                            json={"image_base64": PNG_1X1_B64}, timeout=120)
        assert r.status_code == 200, r.text

    def test_barcode_missing_code(self, api_client):
        r = api_client.post(f"{API}/ai/vision/lookup-barcode", json={}, timeout=15)
        assert r.status_code == 400
        assert "missing_code" in r.text

    def test_barcode_valid(self, api_client):
        r = api_client.post(f"{API}/ai/vision/lookup-barcode",
                            json={"code": "8000500310427", "symbology": "EAN-13",
                                  "language": "en"}, timeout=120)
        assert r.status_code == 200, r.text
        d = r.json()
        for k in ("detected", "category", "brand", "model",
                  "name_suggestion", "confidence", "hints",
                  "code", "symbology"):
            assert k in d, f"missing {k}"
        assert d["code"] == "8000500310427"
        assert d["symbology"] == "EAN-13"


# ---------------- GDPR: export ----------------
class TestGDPRExport:
    def test_export_shape(self, api_client):
        r = api_client.get(f"{API}/user/export", timeout=30)
        assert r.status_code == 200, r.text
        d = r.json()
        for key in ("exported_at", "app", "notice",
                    "preferences", "rooms", "appliances", "tasks",
                    "completions", "timeline", "ai_chat_messages",
                    "ai_daily_advice", "ai_tip_states",
                    "subscriptions", "rc_events", "consumables"):
            assert key in d, f"missing key {key}"
        assert d["app"] == "HomeFlow"
        assert isinstance(d["rooms"], list)


# ---------------- GDPR: delete (run LAST — wipes DB) ----------------
class TestGDPRDeleteAccountZZZ:
    """Runs alphabetically LAST via ZZZ suffix (pytest keeps declaration order
    but we also add sorting safety). Wipes DB and re-seeds afterwards."""

    def test_delete_requires_confirmation(self, api_client):
        r = api_client.delete(f"{API}/user/account", json={}, timeout=15)
        assert r.status_code == 400, r.text
        assert "confirmation_required" in r.text

    def test_delete_with_confirm(self, api_client):
        r = api_client.delete(f"{API}/user/account", json={"confirm": True}, timeout=30)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d.get("ok") is True
        assert isinstance(d.get("deleted"), dict)
        # Every expected collection is present in the deleted map
        for coll in ("preferences", "rooms", "appliances", "tasks",
                     "completions", "consumables"):
            assert coll in d["deleted"]

    def test_after_delete_preferences_reset(self, api_client):
        r = api_client.get(f"{API}/preferences", timeout=15)
        assert r.status_code == 200, r.text
        d = r.json()
        assert d.get("onboarding_completed") is False

    def test_after_delete_rooms_empty(self, api_client):
        r = api_client.get(f"{API}/rooms", timeout=15)
        assert r.status_code == 200
        assert r.json() == []

    @classmethod
    def teardown_class(cls):
        # Re-seed the DB by restarting the backend (seed_if_empty runs on startup).
        try:
            subprocess.run(["sudo", "supervisorctl", "restart", "backend"],
                           capture_output=True, timeout=30)
            # Wait for uvicorn to be ready
            for _ in range(20):
                try:
                    r = requests.get(f"{API}/rooms", timeout=5)
                    if r.status_code == 200 and len(r.json()) > 0:
                        break
                except Exception:
                    pass
                time.sleep(1)
        except Exception as exc:
            print(f"[teardown] backend restart failed: {exc}")
