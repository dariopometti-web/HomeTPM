"""QA seed — creates an empty home (no onboarding applied) so the
HomeBrief empty-state carousel can be validated visually.
"""
from __future__ import annotations
import asyncio, hashlib, os, uuid
from datetime import datetime, timezone, timedelta
import httpx
from dotenv import load_dotenv; load_dotenv()
from motor.motor_asyncio import AsyncIOMotorClient
from auth_module import issue_access_token, hash_refresh, generate_refresh_token

BASE = "http://localhost:8001"
MONGO_URL = os.environ["MONGO_URL"]
DB_NAME = os.environ.get("DB_NAME", "test_database")


async def main():
    c = AsyncIOMotorClient(MONGO_URL); db = c[DB_NAME]
    aid = str(uuid.uuid4())
    sub = hashlib.sha256(f"qa-empty-{uuid.uuid4()}".encode()).hexdigest()
    await db.accounts.insert_one({
        "id": aid, "provider": "apple", "provider_sub_hash": sub,
        "created_at": datetime.now(timezone.utc),
        "last_login_at": datetime.now(timezone.utc), "status": "active",
    })
    at0 = issue_access_token(aid, None)
    rt = generate_refresh_token()
    await db.sessions.insert_one({
        "id": str(uuid.uuid4()), "account_id": aid,
        "refresh_token_hash": hash_refresh(rt), "device_label": "qa-empty",
        "created_at": datetime.now(timezone.utc),
        "last_used_at": datetime.now(timezone.utc),
        "expires_at": datetime.now(timezone.utc) + timedelta(days=30),
        "revoked": False,
    })
    async with httpx.AsyncClient(base_url=BASE, timeout=30) as http:
        r = await http.post("/api/auth/homes", json={"name": "Casa Empty QA"},
                            headers={"Authorization": f"Bearer {at0}"})
        home_id = r.json()["home"]["id"]
        at = r.json()["access_token"]
        # DO NOT call /api/onboarding/apply. Just set language + a rough
        # location so HomeBrief has weather context.
        await http.put("/api/preferences",
                       json={"language": "it",
                             "location": {"lat": 45.46, "lon": 9.19,
                                          "label": "Milano", "country_code": "IT"}},
                       headers={"Authorization": f"Bearer {at}"})
        r = await http.post("/api/suggestions/refresh", json={},
                            headers={"Authorization": f"Bearer {at}"})
        print(f"suggestions refresh → {r.status_code}")
    c.close()
    print(f"AT={at}")
    print(f"RT={rt}")
    print(f"AID={aid}")
    print(f"HOME={home_id}")


if __name__ == "__main__":
    asyncio.run(main())
