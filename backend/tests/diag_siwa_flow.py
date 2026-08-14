"""
Diagnostic script — reproduces the P0 SIWA regressions offline.

Simulates two independent Apple accounts (A + B), each going through:
  1. Login (raw JWT issuance — we bypass Apple JWKS by inserting the account
     record directly and minting a HomeTPM JWT the same way auth_module does).
  2. create_home (POST /api/auth/homes).
  3. onboarding_apply (POST /api/onboarding/apply).
  4. CRUD (GET /rooms, POST /rooms, GET /preferences, PUT /preferences).
  5. Cross-tenant isolation (Account B tries to read Account A's home).
  6. Session persistence (refresh_session → new access_token still works).

Prints an ASCII trace with pass/fail per step.

Run:
    cd /app/backend && python -m tests.diag_siwa_flow
"""
from __future__ import annotations

import asyncio
import hashlib
import os
import uuid
from datetime import datetime, timezone

import httpx
from dotenv import load_dotenv

load_dotenv()

from motor.motor_asyncio import AsyncIOMotorClient  # noqa: E402
from auth_module import issue_access_token, hash_refresh, generate_refresh_token  # noqa: E402


BASE = "http://localhost:8001"
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ.get("DB_NAME", "test_database")
GREEN = "\033[92m"; RED = "\033[91m"; YEL = "\033[93m"; NC = "\033[0m"


def ok(msg):
    print(f"{GREEN}✓{NC} {msg}")


def fail(msg):
    print(f"{RED}✗{NC} {msg}")


def info(msg):
    print(f"{YEL}·{NC} {msg}")


async def seed_account(db, label: str) -> str:
    """Insert a fake account + return its account_id and a valid refresh token."""
    account_id = str(uuid.uuid4())
    sub_hash = hashlib.sha256(f"apple-sub-{label}-{uuid.uuid4()}".encode()).hexdigest()
    await db.accounts.insert_one({
        "id": account_id,
        "provider": "apple",
        "provider_sub_hash": sub_hash,
        "created_at": datetime.now(timezone.utc),
        "last_login_at": datetime.now(timezone.utc),
        "status": "active",
    })
    return account_id


async def seed_session(db, account_id: str) -> tuple[str, str]:
    """Return (access_token, refresh_token) freshly issued for the account."""
    at = issue_access_token(account_id, None)  # no home yet
    rt_raw = generate_refresh_token()
    await db.sessions.insert_one({
        "id": str(uuid.uuid4()),
        "account_id": account_id,
        "refresh_token_hash": hash_refresh(rt_raw),
        "device_label": "diag",
        "created_at": datetime.now(timezone.utc),
        "last_used_at": datetime.now(timezone.utc),
        "expires_at": datetime.now(timezone.utc).replace(microsecond=0) +
                     __import__("datetime").timedelta(days=30),
        "revoked": False,
    })
    return at, rt_raw


async def main():
    client = AsyncIOMotorClient(MONGO_URL)
    db = client[DB_NAME]

    async with httpx.AsyncClient(base_url=BASE, timeout=15) as http:
        print("\n=== DIAG: SIWA multi-tenant flow ===\n")

        # ── ACCOUNT A ───────────────────────────────────────────────────────
        acc_a = await seed_account(db, "A")
        at_a, rt_a = await seed_session(db, acc_a)
        info(f"Account A id={acc_a[:8]}... AT.len={len(at_a)}")

        # 1. Call scoped endpoint WITHOUT home → expect 403
        r = await http.get("/api/rooms", headers={"Authorization": f"Bearer {at_a}"})
        (ok if r.status_code == 403 else fail)(
            f"A: GET /api/rooms without home → {r.status_code} (expected 403)")

        # 2. Create home
        r = await http.post("/api/auth/homes", json={"name": "Casa A"},
                            headers={"Authorization": f"Bearer {at_a}"})
        if r.status_code != 200:
            fail(f"A: POST /api/auth/homes → {r.status_code} {r.text}"); return
        body_a = r.json()
        home_a = body_a["home"]["id"]
        at_a_v2 = body_a["access_token"]
        ok(f"A: home created id={home_a[:8]}... new AT issued (len={len(at_a_v2)})")

        # 3. Verify membership exists
        m = await db.home_memberships.find_one({"account_id": acc_a, "home_id": home_a})
        (ok if m else fail)(f"A: membership row present={m is not None} role={m and m.get('role')}")

        # 4. Onboarding apply (using new AT WITHOUT X-Home-Id header)
        payload = {
            "house_profile": "balanced",
            "daily_pace": "steady",
            "robot_type": "none",
            "household_size": 2,
            "pet_counts": {"cats": 1, "dogs": 0},
            "has_pets": True,
            "room_counts": {"kitchen": 1, "bedroom": 2, "bathroom": 1, "living_room": 1},
            "appliance_keys": ["washer", "fridge"],
            "home_features": ["plants"],
            "language": "it",
            "location": {"lat": 45.46, "lon": 9.19, "label": "Milano", "country_code": "IT"},
        }
        r = await http.post("/api/onboarding/apply", json=payload,
                            headers={"Authorization": f"Bearer {at_a_v2}"})
        (ok if r.status_code == 200 else fail)(
            f"A: POST /api/onboarding/apply (JWT home_id) → {r.status_code}")
        if r.status_code != 200:
            info(r.text)

        # 5. Preferences saved w/ location
        r = await http.get("/api/preferences",
                           headers={"Authorization": f"Bearer {at_a_v2}"})
        (ok if r.status_code == 200 else fail)(f"A: GET /api/preferences → {r.status_code}")
        if r.status_code == 200:
            prefs = r.json()
            loc = prefs.get("location")
            (ok if loc and loc.get("label") == "Milano" else fail)(
                f"A: preferences.location = {loc}")

        # 6. Rooms visible
        r = await http.get("/api/rooms",
                           headers={"Authorization": f"Bearer {at_a_v2}"})
        rooms_a = r.json() if r.status_code == 200 else []
        (ok if r.status_code == 200 else fail)(f"A: GET /api/rooms → {r.status_code} ({len(rooms_a)} rooms)")

        # 7. CRUD: Create a new room manually
        r = await http.post("/api/rooms", json={"name": "Studio", "icon": "briefcase", "color": "#4CAF50"},
                            headers={"Authorization": f"Bearer {at_a_v2}"})
        (ok if r.status_code == 200 else fail)(f"A: POST /api/rooms → {r.status_code}")

        # 8. Refresh session → new AT still authorized
        r = await http.post("/api/auth/refresh", json={"refresh_token": rt_a})
        if r.status_code != 200:
            fail(f"A: refresh failed {r.status_code} {r.text}"); return
        ref_body = r.json()
        at_a_v3 = ref_body["access_token"]; rt_a = ref_body["refresh_token"]
        (ok if ref_body["home_id"] == home_a else fail)(
            f"A: refresh returned home_id={ref_body['home_id']} (expected {home_a[:8]}...)")
        r = await http.get("/api/rooms",
                           headers={"Authorization": f"Bearer {at_a_v3}"})
        (ok if r.status_code == 200 else fail)(f"A: GET /api/rooms after refresh → {r.status_code}")

        # ── ACCOUNT B ───────────────────────────────────────────────────────
        print()
        acc_b = await seed_account(db, "B")
        at_b, rt_b = await seed_session(db, acc_b)
        info(f"Account B id={acc_b[:8]}...")

        # 9. B creates home
        r = await http.post("/api/auth/homes", json={"name": "Casa B"},
                            headers={"Authorization": f"Bearer {at_b}"})
        home_b = r.json()["home"]["id"]; at_b = r.json()["access_token"]
        ok(f"B: home id={home_b[:8]}...")

        # 10. B tries to access A's home via X-Home-Id header → expect 403
        r = await http.get("/api/rooms",
                           headers={"Authorization": f"Bearer {at_b}", "X-Home-Id": home_a})
        (ok if r.status_code == 403 else fail)(
            f"B → A cross-tenant read → {r.status_code} (expected 403)")

        # 11. B sees its own empty room list (no A's data)
        r = await http.get("/api/rooms", headers={"Authorization": f"Bearer {at_b}"})
        rooms_b = r.json() if r.status_code == 200 else []
        (ok if r.status_code == 200 and len(rooms_b) == 0 else fail)(
            f"B: GET /api/rooms → {r.status_code} ({len(rooms_b)} rooms; expected 0)")

        # 12. Subscription status for B → free (no Premium leak)
        r = await http.get("/api/subscription/status", headers={"Authorization": f"Bearer {at_b}"})
        if r.status_code == 200:
            s = r.json()
            (ok if s.get("tier") == "free" else fail)(
                f"B: subscription.tier = {s.get('tier')} (expected free)")
        else:
            fail(f"B: GET /api/subscription/status → {r.status_code}")

        # ── EXTRA HARDENING TESTS ────────────────────────────────────────────
        print()
        info("=== Extra P0 hardening tests ===")

        # 13. Multiple consecutive refresh rotations — each new refresh token
        # must succeed once; the previous one must be invalidated.
        rt_curr = rt_a
        prev_rt: list[str] = []
        for i in range(3):
            r = await http.post("/api/auth/refresh", json={"refresh_token": rt_curr})
            (ok if r.status_code == 200 else fail)(
                f"A: refresh #{i + 1} → {r.status_code}")
            if r.status_code != 200:
                info(r.text); break
            new_rt = r.json()["refresh_token"]
            prev_rt.append(rt_curr)
            rt_curr = new_rt
        # Previous (rotated) refresh tokens must now be rejected.
        for i, old in enumerate(prev_rt):
            r = await http.post("/api/auth/refresh", json={"refresh_token": old})
            (ok if r.status_code == 401 else fail)(
                f"A: reuse of rotated refresh #{i + 1} → {r.status_code} (expected 401)")

        # 14. Cold-start with expired access token but valid refresh token —
        # the app-gate must recover WITHOUT sending the user to /sign-in.
        # We forge an already-expired access token for account A.
        import jwt as pyjwt
        JWT_SECRET = os.environ["HOMETPM_JWT_SECRET"]
        expired_at = pyjwt.encode({
            "iss": "hometpm", "sub": acc_a, "home_id": home_a,
            "iat": int(datetime.now(timezone.utc).timestamp()) - 3600,
            "exp": int(datetime.now(timezone.utc).timestamp()) - 60,
        }, JWT_SECRET, algorithm="HS256")
        # Sanity: expired AT rejected by scoped middleware.
        r = await http.get("/api/rooms", headers={"Authorization": f"Bearer {expired_at}"})
        (ok if r.status_code == 401 else fail)(
            f"A: GET /api/rooms with expired AT → {r.status_code} (expected 401)")
        # But the still-valid refresh token recovers the session.
        r = await http.post("/api/auth/refresh", json={"refresh_token": rt_curr})
        if r.status_code == 200:
            b = r.json()
            new_at = b["access_token"]; rt_curr = b["refresh_token"]
            (ok if b["account_id"] == acc_a and b["home_id"] == home_a else fail)(
                f"A: cold-start refresh → account_id={b['account_id'][:8]} home_id={b['home_id'][:8]} (same as before)")
            r = await http.get("/api/rooms", headers={"Authorization": f"Bearer {new_at}"})
            (ok if r.status_code == 200 else fail)(
                f"A: GET /api/rooms with recovered AT → {r.status_code}")
        else:
            fail(f"A: cold-start refresh failed {r.status_code}")

        # 15. Logout invalidates the current refresh token.
        r = await http.post("/api/auth/logout", json={"refresh_token": rt_curr})
        (ok if r.status_code == 200 else fail)(f"A: logout → {r.status_code}")
        r = await http.post("/api/auth/refresh", json={"refresh_token": rt_curr})
        (ok if r.status_code == 401 else fail)(
            f"A: refresh after logout → {r.status_code} (expected 401)")

        # ── SESSION LIFECYCLE HARDENING (P0 iter 35) ────────────────────────
        # Regression from real TestFlight (Aug 14): after ~1h of inactivity
        # the app started to lose the session mid-navigation. Root cause:
        # NativeGate.refreshSession() and the axios interceptor could race
        # by sending the SAME refresh_token twice — the first request
        # rotated the RT, the second arrived invalidated and 401'd →
        # client's catch called clearSession() and wiped the just-refreshed
        # tokens. These tests SIMULATE the race at the backend level.
        print()
        info("=== Session single-flight + rotation cycles (iter 35) ===")

        # 15c. Seed a fresh account+session for A2 to test the race in isolation.
        acc_race = await seed_account(db, "race")
        _, rt_race = await seed_session(db, acc_race)
        # Fire 10 concurrent /api/auth/refresh with the SAME rt. Backend must
        # allow exactly ONE to succeed; the other 9 arrive after rotation and
        # MUST get 401. This is the atomicity guarantee that makes the
        # client-side single-flight safe: even if concurrency slips through
        # on the client, only one caller can drain the token.
        import asyncio as _asyncio
        tasks = [http.post("/api/auth/refresh", json={"refresh_token": rt_race}) for _ in range(10)]
        results = await _asyncio.gather(*tasks, return_exceptions=True)
        ok_count = sum(1 for r in results if not isinstance(r, Exception) and r.status_code == 200)
        rejected = sum(1 for r in results if not isinstance(r, Exception) and r.status_code == 401)
        (ok if ok_count == 1 and rejected == 9 else fail)(
            f"race: 10 concurrent refresh → {ok_count} OK / {rejected} rejected (expected 1/9)")

        # 15d. Three consecutive expiry+refresh cycles must preserve
        # account_id + home_id and never require re-SIWA.
        # First create a home for acc_race, then loop.
        # Need a valid AT for the home creation.
        # We use issue_access_token directly (same helper the login endpoint uses).
        from auth_module import issue_access_token as _issue
        # Refresh once to obtain the current-valid RT (the race left it rotated).
        good = [r for r in results if not isinstance(r, Exception) and r.status_code == 200][0]
        rt_race = good.json()["refresh_token"]
        at_race_boot = good.json()["access_token"]
        r = await http.post("/api/auth/homes", json={"name": "Casa Race"},
                            headers={"Authorization": f"Bearer {at_race_boot}"})
        (ok if r.status_code == 200 else fail)(f"race: home created → {r.status_code}")
        home_race = r.json()["home"]["id"]

        for cycle in range(3):
            # Simulate access-token expiry: obtain a new AT via refresh.
            r = await http.post("/api/auth/refresh", json={"refresh_token": rt_race})
            if r.status_code != 200:
                fail(f"race: cycle {cycle + 1} refresh → {r.status_code}"); break
            body = r.json()
            (ok if body["account_id"] == acc_race and body["home_id"] == home_race else fail)(
                f"race: cycle {cycle + 1} preserved account/home (acc={body['account_id'][:8]}, home={body['home_id'][:8]})")
            rt_race = body["refresh_token"]
            at_race_boot = body["access_token"]
            # Use the new AT for a real API call — must return 200.
            r = await http.get("/api/rooms",
                               headers={"Authorization": f"Bearer {at_race_boot}"})
            (ok if r.status_code == 200 else fail)(
                f"race: cycle {cycle + 1} GET /api/rooms with new AT → {r.status_code}")

        # 15e. Sanity: the FINAL rt is still valid (chain hasn't broken).
        r = await http.get("/api/auth/me",
                           headers={"Authorization": f"Bearer {at_race_boot}"})
        (ok if r.status_code == 200 else fail)(
            f"race: /auth/me after 3 refresh cycles → {r.status_code}")

        # Cleanup race account.
        await db.sessions.delete_many({"account_id": acc_race})
        await db.home_memberships.delete_many({"account_id": acc_race})
        await db.homes.delete_many({"owner_account_id": acc_race})
        await db.accounts.delete_many({"id": acc_race})
        for coll in ("tasks", "rooms", "appliances", "preferences", "subscriptions"):
            await db[coll].delete_many({"home_id": home_race})

        # ── ONBOARDING LIFECYCLE HARDENING (P0 iter 34) ─────────────────────
        # Regression from real TestFlight: "location search returns nothing"
        # + "onboarding restarts on cold boot". Both stem from the same root
        # cause — /api/weather/search was gated by require_home_scope so it
        # returned 403 during onboarding (user has no home yet), forcing the
        # user to Skip → skip() didn't call ensureHome → homeId stayed null
        # → cold-boot gate loops back to onboarding.
        print()
        info("=== Onboarding lifecycle (iter 34) ===")

        # 15a. Weather search must be public (no auth required).
        r = await http.get("/api/weather/search",
                           params={"q": "Cornaredo", "lang": "it"})
        (ok if r.status_code == 200 else fail)(
            f"weather/search WITHOUT bearer → {r.status_code} (expected 200)")
        if r.status_code == 200:
            results = r.json().get("results", [])
            (ok if len(results) > 0 else fail)(
                f"weather/search Cornaredo → {len(results)} results")

        # 15b. Weather search must also work WITH a bearer that has NO home
        # (this is the actual onboarding scenario — user signed in but hasn't
        # called /auth/homes yet).
        acc_new = await seed_account(db, "onboarding")
        at_new_login, _ = await seed_session(db, acc_new)
        r = await http.get("/api/weather/search",
                           params={"q": "Cornaredo", "lang": "it"},
                           headers={"Authorization": f"Bearer {at_new_login}"})
        (ok if r.status_code == 200 else fail)(
            f"weather/search WITH bearer (no home) → {r.status_code}")

        # Cleanup for this account.
        await db.sessions.delete_many({"account_id": acc_new})
        await db.accounts.delete_many({"id": acc_new})

        # 16. Delete-account: revokes remaining sessions AND wipes home data.
        # First, re-authenticate A so we can call DELETE /api/auth/account.
        at_new, rt_new = await seed_session(db, acc_a)
        r = await http.delete("/api/auth/account", headers={"Authorization": f"Bearer {at_new}"})
        (ok if r.status_code == 200 else fail)(f"A: DELETE /api/auth/account → {r.status_code}")
        # Home data must be gone: check raw DB.
        remaining_rooms = await db.rooms.count_documents({"home_id": home_a})
        (ok if remaining_rooms == 0 else fail)(
            f"A: rooms remaining after account delete = {remaining_rooms} (expected 0)")
        remaining_prefs = await db.preferences.count_documents({"home_id": home_a})
        (ok if remaining_prefs == 0 else fail)(
            f"A: preferences remaining = {remaining_prefs} (expected 0)")
        # Any subsequent refresh with a previously-valid RT must fail.
        r = await http.post("/api/auth/refresh", json={"refresh_token": rt_new})
        (ok if r.status_code == 401 else fail)(
            f"A: refresh after delete-account → {r.status_code} (expected 401)")
        # Trying to sign in again (simulated by seeding a new session for the
        # same account_id) must NOT resurrect the old home — account is now
        # soft-deleted so /api/auth/me should fail cleanly.
        at_ghost, _ = await seed_session(db, acc_a)
        r = await http.get("/api/auth/me", headers={"Authorization": f"Bearer {at_ghost}"})
        (ok if r.status_code == 401 else fail)(
            f"A: /auth/me on deleted account → {r.status_code} (expected 401)")

        print("\n=== END ===")

    # cleanup — do NOT delete legacy prefs; only remove our test accounts
    await db.sessions.delete_many({"account_id": {"$in": [acc_a, acc_b]}})
    await db.home_memberships.delete_many({"account_id": {"$in": [acc_a, acc_b]}})
    await db.homes.delete_many({"owner_account_id": {"$in": [acc_a, acc_b]}})
    await db.accounts.delete_many({"id": {"$in": [acc_a, acc_b]}})
    for coll in ("tasks", "rooms", "appliances", "preferences", "subscriptions"):
        await db[coll].delete_many({"home_id": {"$in": [home_a, home_b]}})
    client.close()


if __name__ == "__main__":
    asyncio.run(main())
