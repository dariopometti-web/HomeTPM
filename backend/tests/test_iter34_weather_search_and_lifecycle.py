"""
Iter 34 — Fix di post-TestFlight P0.

Copre:
  FIX #1 — /api/weather/search deve essere pubblico (no auth, no home).
          Regressione: q vuoto e città inesistente non devono fare 500.
  FIX #1 SECURITY — /api/weather (current) DEVE ancora richiedere auth+home
                     quando lat/lon non sono presenti (401 senza bearer).
  FIX #2 — POST /api/auth/homes idempotente: chiamandolo due volte per lo
           stesso account restituisce lo STESSO home_id, non duplica membership,
           e ruota sempre l'access_token con la claim home_id.
  LIFECYCLE — simulazione end-to-end del bug reale del TestFlight:
              search (no home) → create home → onboarding con Cornaredo →
              kill+reopen (refresh) → dati ancora presenti.
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import uuid
from datetime import datetime, timedelta, timezone

import httpx
import pytest
import jwt as pyjwt
from dotenv import load_dotenv

load_dotenv("/app/backend/.env")

import sys
sys.path.insert(0, "/app/backend")

from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402
from auth_module import (  # noqa: E402
    generate_refresh_token,
    hash_refresh,
    issue_access_token,
)

BASE = "http://localhost:8001"
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ.get("DB_NAME", "test_database")
JWT_SECRET = os.environ["HOMETPM_JWT_SECRET"]


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

async def _seed_account(db, label: str) -> str:
    acc_id = str(uuid.uuid4())
    sub = hashlib.sha256(f"TEST-iter34-{label}-{uuid.uuid4()}".encode()).hexdigest()
    await db.accounts.insert_one({
        "id": acc_id,
        "provider": "apple",
        "provider_sub_hash": sub,
        "status": "active",
        "created_at": datetime.now(timezone.utc),
        "last_login_at": datetime.now(timezone.utc),
    })
    return acc_id


async def _seed_session(db, account_id: str) -> tuple[str, str]:
    at = issue_access_token(account_id, None)
    rt_raw = generate_refresh_token()
    await db.sessions.insert_one({
        "id": str(uuid.uuid4()),
        "account_id": account_id,
        "refresh_token_hash": hash_refresh(rt_raw),
        "device_label": "pytest-iter34",
        "created_at": datetime.now(timezone.utc),
        "last_used_at": datetime.now(timezone.utc),
        "expires_at": datetime.now(timezone.utc) + timedelta(days=30),
        "revoked": False,
    })
    return at, rt_raw


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture(scope="module")
def event_loop():
    loop = asyncio.new_event_loop()
    yield loop
    loop.close()


@pytest.fixture(scope="module")
def db():
    client = AsyncIOMotorClient(MONGO_URL)
    yield client[DB_NAME]
    client.close()


@pytest.fixture(scope="module")
def http_client():
    with httpx.Client(base_url=BASE, timeout=15.0) as c:
        yield c


@pytest.fixture(scope="module")
def state():
    return {"accounts": [], "homes": []}


@pytest.fixture(scope="module", autouse=True)
def _cleanup(state, db, event_loop):
    yield
    accs = state.get("accounts") or []
    homes = state.get("homes") or []

    async def _do():
        if accs:
            await db.sessions.delete_many({"account_id": {"$in": accs}})
            await db.home_memberships.delete_many({"account_id": {"$in": accs}})
            await db.accounts.delete_many({"id": {"$in": accs}})
            await db.homes.delete_many({"owner_account_id": {"$in": accs}})
        if homes:
            for coll in ("tasks", "rooms", "appliances", "preferences", "subscriptions"):
                await db[coll].delete_many({"home_id": {"$in": homes}})

    event_loop.run_until_complete(_do())


# ===========================================================================
# FIX #1 — /api/weather/search deve essere pubblico
# ===========================================================================

class TestFix1WeatherSearchPublic:

    def test_01_search_cornaredo_no_auth_returns_200(self, http_client):
        r = http_client.get("/api/weather/search",
                            params={"q": "Cornaredo", "lang": "it"})
        assert r.status_code == 200, r.text
        body = r.json()
        assert "results" in body
        results = body["results"]
        assert isinstance(results, list)
        assert len(results) >= 1, f"expected ≥1 result for Cornaredo, got {results}"
        first = results[0]
        # Il risultato deve contenere lat/lon per essere utilizzabile in onboarding
        assert "lat" in first or "latitude" in first, f"missing lat in {first}"
        assert "lon" in first or "longitude" in first, f"missing lon in {first}"

    def test_02_search_with_bearer_no_home_still_200(self, db, http_client, state, event_loop):
        """Scenario onboarding step 8: user ha bearer ma nessuna home."""
        acc = event_loop.run_until_complete(_seed_account(db, "search-bearer"))
        at, _ = event_loop.run_until_complete(_seed_session(db, acc))
        state["accounts"].append(acc)
        r = http_client.get("/api/weather/search",
                            params={"q": "Cornaredo", "lang": "it"},
                            headers={"Authorization": f"Bearer {at}"})
        assert r.status_code == 200, r.text
        assert len(r.json().get("results", [])) >= 1

    def test_03_search_empty_query_graceful(self, http_client):
        r = http_client.get("/api/weather/search", params={"q": ""})
        assert r.status_code in (200, 400, 422), \
            f"empty q must NOT be 500, got {r.status_code}: {r.text}"
        if r.status_code == 200:
            assert r.json().get("results", []) == [] or isinstance(
                r.json().get("results"), list)

    def test_04_search_nonexistent_city_graceful(self, http_client):
        r = http_client.get("/api/weather/search",
                            params={"q": "NonExistentCityXYZ12345", "lang": "it"})
        assert r.status_code == 200, f"nonexistent city must not be 500: {r.text}"
        results = r.json().get("results", [])
        assert isinstance(results, list)
        assert len(results) == 0, f"expected empty list, got {results}"


# ===========================================================================
# FIX #1 SECURITY — /api/weather (current) rimane protetto
# ===========================================================================

class TestFix1SecurityWeatherStillGated:

    def test_05_weather_without_bearer_401(self, http_client):
        """GET /api/weather (senza lat/lon) senza bearer → 401.
        Il /search è pubblico ma il /weather (current) deve restare auth-gated.
        """
        r = http_client.get("/api/weather")
        assert r.status_code == 401, \
            f"/api/weather senza bearer deve essere 401, got {r.status_code}: {r.text}"

    def test_06_weather_with_bearer_no_home_still_needs_home(self, db, http_client,
                                                              state, event_loop):
        """Con bearer ma senza home + senza lat/lon → deve fallire (403/400/422)."""
        acc = event_loop.run_until_complete(_seed_account(db, "weather-nohome"))
        at, _ = event_loop.run_until_complete(_seed_session(db, acc))
        state["accounts"].append(acc)
        r = http_client.get("/api/weather",
                            headers={"Authorization": f"Bearer {at}"})
        # Deve essere NON-200: o scope middleware (403) oppure "location missing" (400)
        assert r.status_code != 200, \
            f"/api/weather senza home e senza lat/lon non deve tornare 200, got {r.status_code}: {r.text}"
        assert r.status_code in (400, 401, 403, 404, 422), \
            f"expected client error, got {r.status_code}: {r.text}"


# ===========================================================================
# FIX #2 — POST /api/auth/homes idempotente
# ===========================================================================

class TestFix2HomesIdempotency:

    def test_07_create_home_twice_same_account_same_home_id(self, db, http_client,
                                                             state, event_loop):
        acc = event_loop.run_until_complete(_seed_account(db, "idemp"))
        at, _ = event_loop.run_until_complete(_seed_session(db, acc))
        state["accounts"].append(acc)

        r1 = http_client.post("/api/auth/homes",
                              json={"name": "TEST_Idemp_A"},
                              headers={"Authorization": f"Bearer {at}"})
        assert r1.status_code == 200, r1.text
        b1 = r1.json()
        assert "home" in b1 and "access_token" in b1
        home_id_1 = b1["home"]["id"]
        at1 = b1["access_token"]
        state["homes"].append(home_id_1)

        # Seconda chiamata (con AT rotato che contiene già home_id)
        r2 = http_client.post("/api/auth/homes",
                              json={"name": "TEST_Idemp_A_v2"},
                              headers={"Authorization": f"Bearer {at1}"})
        assert r2.status_code == 200, r2.text
        b2 = r2.json()
        home_id_2 = b2["home"]["id"]
        at2 = b2["access_token"]

        # Idempotenza: stesso home_id
        assert home_id_2 == home_id_1, \
            f"non-idempotent: first={home_id_1} second={home_id_2}"

        # AT rotato sempre presente e con claim home_id
        assert at2 and len(at2) > 100
        decoded = pyjwt.decode(at2, JWT_SECRET, algorithms=["HS256"],
                                options={"verify_aud": False})
        assert decoded.get("home_id") == home_id_1, \
            f"AT claim home_id mismatch: {decoded}"
        assert decoded.get("sub") == acc

        # Terza chiamata con AT originale (senza home) → ancora stesso home_id
        r3 = http_client.post("/api/auth/homes",
                              json={"name": "TEST_Idemp_A_v3"},
                              headers={"Authorization": f"Bearer {at}"})
        assert r3.status_code == 200, r3.text
        assert r3.json()["home"]["id"] == home_id_1

        # Nessuna membership duplicata
        memberships = event_loop.run_until_complete(
            db.home_memberships.count_documents({"account_id": acc}))
        assert memberships == 1, \
            f"expected 1 membership, got {memberships} (duplicate created)"

        # Nessuna home duplicata sotto lo stesso owner
        homes_count = event_loop.run_until_complete(
            db.homes.count_documents({"owner_account_id": acc}))
        assert homes_count == 1, \
            f"expected 1 home owned by account, got {homes_count}"


# ===========================================================================
# LIFECYCLE — Simulazione fedele del bug del TestFlight
# ===========================================================================

class TestLifecycleTestFlightSimulation:

    def test_08_full_lifecycle_search_home_onboarding_refresh_persist(
            self, db, http_client, state, event_loop):

        # (a) seed account A + session (utente ha appena fatto SIWA)
        acc = event_loop.run_until_complete(_seed_account(db, "lifecycle"))
        at, rt = event_loop.run_until_complete(_seed_session(db, acc))
        state["accounts"].append(acc)
        assert at and rt

        # (b) GET /api/weather/search?q=Cornaredo (no home) → 200
        r = http_client.get("/api/weather/search",
                            params={"q": "Cornaredo", "lang": "it"},
                            headers={"Authorization": f"Bearer {at}"})
        assert r.status_code == 200, f"step b: {r.text}"
        results = r.json().get("results", [])
        assert len(results) >= 1, "step b: no Cornaredo results"
        first = results[0]
        lat = first.get("lat") or first.get("latitude")
        lon = first.get("lon") or first.get("longitude")
        label = first.get("label") or first.get("name") or "Cornaredo"
        assert lat is not None and lon is not None

        # (c) POST /api/auth/homes → home creata + AT ruotato
        r = http_client.post("/api/auth/homes",
                             json={"name": "TEST_Casa_Lifecycle"},
                             headers={"Authorization": f"Bearer {at}"})
        assert r.status_code == 200, f"step c: {r.text}"
        body = r.json()
        home_id = body["home"]["id"]
        at = body["access_token"]
        state["homes"].append(home_id)
        # AT deve contenere home_id
        decoded = pyjwt.decode(at, JWT_SECRET, algorithms=["HS256"],
                                options={"verify_aud": False})
        assert decoded.get("home_id") == home_id

        # (d) GET /api/preferences → vuoto (200, ma senza location)
        r = http_client.get("/api/preferences",
                            headers={"Authorization": f"Bearer {at}"})
        assert r.status_code == 200, f"step d: {r.text}"
        # location può essere assente o None a questo stadio
        assert r.json().get("location") in (None, {}, [])

        # (e) POST /api/onboarding/apply con location Cornaredo → 200
        payload = {
            "house_profile": "balanced", "daily_pace": "steady",
            "robot_type": "none", "household_size": 2,
            "pet_counts": {"cats": 0, "dogs": 0}, "has_pets": False,
            "room_counts": {"kitchen": 1, "bedroom": 1,
                            "bathroom": 1, "living_room": 1},
            "appliance_keys": ["fridge"], "home_features": [],
            "language": "it",
            "location": {"lat": float(lat), "lon": float(lon),
                         "label": "Cornaredo", "country_code": "IT"},
        }
        r = http_client.post("/api/onboarding/apply", json=payload,
                             headers={"Authorization": f"Bearer {at}"})
        assert r.status_code == 200, f"step e: {r.text}"

        # (f) GET /api/preferences → location Cornaredo presente
        r = http_client.get("/api/preferences",
                            headers={"Authorization": f"Bearer {at}"})
        assert r.status_code == 200, f"step f: {r.text}"
        loc = r.json().get("location")
        assert loc, f"step f: location missing after onboarding: {r.json()}"
        assert loc.get("label") == "Cornaredo"
        assert abs(loc.get("lat") - float(lat)) < 0.01
        assert abs(loc.get("lon") - float(lon)) < 0.01

        # (g) kill+reopen simulato: POST /api/auth/refresh
        r = http_client.post("/api/auth/refresh", json={"refresh_token": rt})
        assert r.status_code == 200, f"step g: {r.text}"
        b = r.json()
        assert b["home_id"] == home_id, \
            f"step g: refresh returned different home_id {b['home_id']} vs {home_id}"
        assert b["account_id"] == acc
        recovered_at = b["access_token"]

        # (h) GET /api/preferences con AT recuperato → stessa location
        r = http_client.get("/api/preferences",
                            headers={"Authorization": f"Bearer {recovered_at}"})
        assert r.status_code == 200, f"step h: {r.text}"
        loc2 = r.json().get("location")
        assert loc2, f"step h: location lost after refresh: {r.json()}"
        assert loc2.get("label") == "Cornaredo"
        assert abs(loc2.get("lat") - float(lat)) < 0.01
