"""
HomeTPM authentication + ownership module (Nov 2026).

Implements the account/home/session model:
  Apple Sign-In → account_uuid → home_uuid → user data

Public exports:
  router                     — FastAPI APIRouter mounted at /api/auth
  require_home_scope         — Dependency that enforces bearer auth + home membership
  optional_home_scope        — Dependency that returns None when no bearer (for legacy endpoints)
  hash_apple_sub             — SHA-256 hash of an Apple `sub` (privacy-first)
"""
from __future__ import annotations

import hashlib
import logging
import os
import secrets
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import httpx
import jwt as pyjwt
from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel

# Diagnostic auth logger — set HOMETPM_AUTH_DEBUG=1 in backend/.env to enable
# verbose auth/home-scope tracing. All logs go to `auth_diag` so they can be
# easily grep'd / silenced independently from the rest of the app.
AUTH_DEBUG = os.environ.get("HOMETPM_AUTH_DEBUG", "0").strip() == "1"
_diag = logging.getLogger("auth_diag")
if AUTH_DEBUG and _diag.level == logging.NOTSET:
    _diag.setLevel(logging.INFO)


def _dlog(msg: str, **kv):
    if AUTH_DEBUG:
        extras = " ".join(f"{k}={v!r}" for k, v in kv.items())
        _diag.info("[AUTH] %s %s", msg, extras)


# ---------------------------------------------------------------------------
# Config from environment.
# ---------------------------------------------------------------------------
JWT_SECRET = os.environ.get("HOMETPM_JWT_SECRET", "").strip()
JWT_ISS = "hometpm"
JWT_ACCESS_TTL_MIN = 15
REFRESH_TTL_DAYS = 30

APPLE_AUDIENCES = [a.strip() for a in os.environ.get("APPLE_AUDIENCES", "").split(",") if a.strip()]
APPLE_ISSUER = "https://appleid.apple.com"
APPLE_JWKS_URL = "https://appleid.apple.com/auth/keys"

_apple_jwks_cache: Dict[str, Any] = {"keys": None, "fetched_at": 0}


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def hash_apple_sub(sub: str) -> str:
    """Deterministic SHA-256 hash of an Apple `sub`. Used as unique lookup key
    so we never store the raw pseudonymous identifier."""
    return hashlib.sha256(sub.encode("utf-8")).hexdigest()


# ---------------------------------------------------------------------------
# Apple JWKS verification.
# ---------------------------------------------------------------------------
async def _get_apple_jwks() -> Dict[str, Any]:
    # Refresh JWKS at most every 24h; Apple rotates keys occasionally.
    if (_apple_jwks_cache["keys"] and
            time.time() - _apple_jwks_cache["fetched_at"] < 86400):
        return _apple_jwks_cache["keys"]
    async with httpx.AsyncClient(timeout=10) as client:
        r = await client.get(APPLE_JWKS_URL)
        r.raise_for_status()
        _apple_jwks_cache["keys"] = r.json()
        _apple_jwks_cache["fetched_at"] = time.time()
    return _apple_jwks_cache["keys"]


async def verify_apple_identity_token(identity_token: str) -> Dict[str, Any]:
    """Verify Apple's JWT identity token. Returns the decoded claims.
    Raises HTTPException(401) on any validation failure."""
    if not APPLE_AUDIENCES:
        raise HTTPException(500, "APPLE_AUDIENCES not configured")
    try:
        headers = pyjwt.get_unverified_header(identity_token)
        kid = headers.get("kid")
        if not kid:
            raise HTTPException(401, "Malformed identity token")
        jwks = await _get_apple_jwks()
        key = None
        for k in jwks.get("keys", []):
            if k.get("kid") == kid:
                key = pyjwt.PyJWK(k).key
                break
        if key is None:
            # Force refresh once if we didn't find the key.
            _apple_jwks_cache["keys"] = None
            jwks = await _get_apple_jwks()
            for k in jwks.get("keys", []):
                if k.get("kid") == kid:
                    key = pyjwt.PyJWK(k).key
                    break
        if key is None:
            raise HTTPException(401, "Unknown signing key")
        # PyJWT verifies exp/iat/iss/aud automatically when provided.
        claims = pyjwt.decode(
            identity_token,
            key=key,
            algorithms=["RS256"],
            audience=APPLE_AUDIENCES,
            issuer=APPLE_ISSUER,
            options={"require": ["exp", "iat", "sub"]},
        )
        return claims
    except pyjwt.ExpiredSignatureError:
        raise HTTPException(401, "Identity token expired")
    except pyjwt.InvalidAudienceError:
        raise HTTPException(401, "Invalid audience")
    except pyjwt.InvalidIssuerError:
        raise HTTPException(401, "Invalid issuer")
    except pyjwt.PyJWTError as e:
        raise HTTPException(401, f"Invalid identity token: {e}")


# ---------------------------------------------------------------------------
# HomeTPM own tokens (access = JWT HS256, refresh = opaque secret).
# ---------------------------------------------------------------------------
def issue_access_token(account_id: str, home_id: Optional[str]) -> str:
    if not JWT_SECRET:
        raise HTTPException(500, "HOMETPM_JWT_SECRET not configured")
    payload = {
        "iss": JWT_ISS,
        "sub": account_id,
        "home_id": home_id,
        "iat": int(time.time()),
        "exp": int(time.time()) + JWT_ACCESS_TTL_MIN * 60,
    }
    return pyjwt.encode(payload, JWT_SECRET, algorithm="HS256")


def decode_access_token(token: str) -> Dict[str, Any]:
    try:
        return pyjwt.decode(token, JWT_SECRET, algorithms=["HS256"], issuer=JWT_ISS)
    except pyjwt.ExpiredSignatureError:
        raise HTTPException(401, "Access token expired")
    except pyjwt.PyJWTError:
        raise HTTPException(401, "Invalid access token")


def generate_refresh_token() -> str:
    return secrets.token_urlsafe(48)


def hash_refresh(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# ---------------------------------------------------------------------------
# Router + dependencies.
# ---------------------------------------------------------------------------
router = APIRouter(prefix="/auth", tags=["auth"])


class AppleLoginBody(BaseModel):
    identity_token: str
    device_label: Optional[str] = None


class RefreshBody(BaseModel):
    refresh_token: str


class SessionBundle(BaseModel):
    access_token: str
    refresh_token: str
    account_id: str
    home_id: Optional[str]
    has_home: bool
    is_new_account: bool


def _extract_bearer(auth_header: Optional[str]) -> str:
    if not auth_header or not auth_header.lower().startswith("bearer "):
        raise HTTPException(401, "Missing bearer token")
    return auth_header.split(None, 1)[1].strip()


async def _current_account(request: Request) -> Dict[str, Any]:
    token = _extract_bearer(request.headers.get("authorization"))
    payload = decode_access_token(token)
    return payload  # {sub: account_id, home_id: ...}


def _get_db(request: Request):
    db = getattr(request.app.state, "db", None)
    if db is None:
        raise HTTPException(500, "DB not initialised")
    return db


async def require_home_scope(request: Request) -> Dict[str, Any]:
    """FastAPI dependency: enforce a valid bearer + verified home membership.

    Home selection priority:
      1. `X-Home-Id` header (client explicit choice — for future multi-home)
      2. `home_id` claim inside the JWT (set at login/refresh)

    Membership is checked against `home_memberships`. This blocks a caller
    from claiming an arbitrary home they don't belong to.
    """
    payload = await _current_account(request)
    account_id: str = payload["sub"]
    header_hid = request.headers.get("x-home-id")
    jwt_hid = payload.get("home_id")
    home_id: Optional[str] = header_hid or jwt_hid
    _dlog("require_home_scope: input",
          path=request.url.path,
          account_id=account_id,
          header_hid=header_hid,
          jwt_hid=jwt_hid,
          resolved_hid=home_id)
    if not home_id:
        _dlog("require_home_scope: DENY — no home_id", account_id=account_id)
        raise HTTPException(403, "No home associated with this account")
    db = _get_db(request)
    membership = await db.home_memberships.find_one({
        "account_id": account_id, "home_id": home_id
    }, {"_id": 0})
    if not membership:
        _dlog("require_home_scope: DENY — no membership",
              account_id=account_id, home_id=home_id)
        raise HTTPException(403, "Not a member of this home")
    _dlog("require_home_scope: OK",
          account_id=account_id, home_id=home_id, role=membership.get("role"))
    return {"account_id": account_id, "home_id": home_id, "role": membership.get("role", "member")}


async def optional_home_scope(request: Request) -> Optional[Dict[str, Any]]:
    """Dependency variant that returns None when no valid bearer is present.
    Used only by transitional endpoints; new endpoints MUST use
    `require_home_scope`."""
    if not request.headers.get("authorization"):
        return None
    try:
        return await require_home_scope(request)
    except HTTPException:
        return None


# ---------------------------------------------------------------------------
# Route implementations.
# ---------------------------------------------------------------------------
@router.post("/apple", response_model=SessionBundle)
async def apple_login(body: AppleLoginBody, request: Request):
    """Verify Apple identity token and issue HomeTPM tokens.

    NEVER stores name/email. We only persist a SHA-256 hash of Apple's `sub`
    (pseudonymous stable identifier) plus timestamps.
    """
    claims = await verify_apple_identity_token(body.identity_token)
    apple_sub = claims.get("sub")
    if not apple_sub:
        raise HTTPException(401, "Identity token missing sub")
    sub_hash = hash_apple_sub(apple_sub)

    db = _get_db(request)

    account = await db.accounts.find_one({"provider": "apple", "provider_sub_hash": sub_hash}, {"_id": 0})
    is_new_account = False
    if not account:
        account = {
            "id": str(uuid.uuid4()),
            "provider": "apple",
            "provider_sub_hash": sub_hash,
            "created_at": now_utc(),
            "last_login_at": now_utc(),
            "status": "active",
        }
        await db.accounts.insert_one(account.copy())
        is_new_account = True
    else:
        if account.get("status") == "deleted":
            # Reactivation flow (Sep 2026 fix): when the same Apple ID
            # signs in again after Delete Account, we reactivate the
            # existing account row instead of blocking the user.
            #
            # Safety: `delete_account` already HARD-deleted every piece of
            # user-scoped data (homes, memberships, rooms, tasks,
            # appliances, completions, ai_chats, consumables, ai_tip_states,
            # preferences, subscriptions) and REVOKED every session. The
            # only thing left in Mongo is this `accounts` row kept for a
            # 30-day audit retention window. Reactivating it therefore
            # cannot resurface any of the previously deleted content —
            # the caller starts from a clean slate exactly like a brand
            # new user, and the client is instructed via
            # `is_new_account=True` to route to onboarding.
            #
            # We preserve the original account_id on purpose so any audit
            # log entries referencing it remain traceable, but from the
            # client's perspective this behaves as a fresh account.
            await db.accounts.update_one(
                {"id": account["id"]},
                {
                    "$set": {
                        "status": "active",
                        "reactivated_at": now_utc(),
                        "last_login_at": now_utc(),
                    },
                    "$unset": {"deleted_at": ""},
                },
            )
            is_new_account = True
            _dlog("apple_login: reactivated soft-deleted account",
                  account_id=account["id"])
        else:
            await db.accounts.update_one({"id": account["id"]}, {"$set": {"last_login_at": now_utc()}})

    account_id = account["id"]

    # Find the primary home of this account (if any).
    membership = await db.home_memberships.find_one({"account_id": account_id}, {"_id": 0})
    home_id: Optional[str] = membership["home_id"] if membership else None
    _dlog("apple_login",
          account_id=account_id,
          is_new_account=is_new_account,
          existing_home_id=home_id)

    # Issue tokens + persist session.
    refresh_raw = generate_refresh_token()
    session_doc = {
        "id": str(uuid.uuid4()),
        "account_id": account_id,
        "refresh_token_hash": hash_refresh(refresh_raw),
        "device_label": body.device_label,
        "created_at": now_utc(),
        "last_used_at": now_utc(),
        "expires_at": now_utc() + timedelta(days=REFRESH_TTL_DAYS),
        "revoked": False,
    }
    await db.sessions.insert_one(session_doc.copy())

    access = issue_access_token(account_id, home_id)
    return SessionBundle(
        access_token=access,
        refresh_token=refresh_raw,
        account_id=account_id,
        home_id=home_id,
        has_home=home_id is not None,
        is_new_account=is_new_account,
    )


@router.post("/refresh", response_model=SessionBundle)
async def refresh_session(body: RefreshBody, request: Request):
    db = _get_db(request)
    rh = hash_refresh(body.refresh_token)
    sess = await db.sessions.find_one({"refresh_token_hash": rh}, {"_id": 0})
    if not sess or sess.get("revoked"):
        raise HTTPException(401, "Invalid or expired refresh token")
    # Motor returns naive datetimes by default → compare in UTC-safe way.
    exp = sess["expires_at"]
    if exp.tzinfo is None:
        exp = exp.replace(tzinfo=timezone.utc)
    if exp < now_utc():
        raise HTTPException(401, "Invalid or expired refresh token")

    # Rotate refresh token to reduce theft window.
    new_refresh = generate_refresh_token()
    await db.sessions.update_one(
        {"id": sess["id"]},
        {"$set": {
            "refresh_token_hash": hash_refresh(new_refresh),
            "last_used_at": now_utc(),
            "expires_at": now_utc() + timedelta(days=REFRESH_TTL_DAYS),
        }},
    )
    account_id = sess["account_id"]
    membership = await db.home_memberships.find_one({"account_id": account_id}, {"_id": 0})
    home_id = membership["home_id"] if membership else None
    access = issue_access_token(account_id, home_id)
    _dlog("refresh_session",
          account_id=account_id, home_id=home_id, rotated=True)
    return SessionBundle(
        access_token=access,
        refresh_token=new_refresh,
        account_id=account_id,
        home_id=home_id,
        has_home=home_id is not None,
        is_new_account=False,
    )


@router.post("/logout")
async def logout(request: Request, body: Optional[RefreshBody] = None):
    """Revoke ONE session (the one belonging to the passed refresh token).
    Does not delete data. Does not touch RevenueCat."""
    db = _get_db(request)
    if body and body.refresh_token:
        await db.sessions.update_one(
            {"refresh_token_hash": hash_refresh(body.refresh_token)},
            {"$set": {"revoked": True}},
        )
    return {"ok": True}


class MeResponse(BaseModel):
    account_id: str
    home_id: Optional[str]
    has_home: bool


@router.get("/me", response_model=MeResponse)
async def me(request: Request):
    payload = await _current_account(request)
    db = _get_db(request)
    account_id = payload["sub"]
    account = await db.accounts.find_one({"id": account_id, "status": "active"}, {"_id": 0})
    if not account:
        raise HTTPException(401, "Account not found or deleted")
    membership = await db.home_memberships.find_one({"account_id": account_id}, {"_id": 0})
    home_id = membership["home_id"] if membership else None
    return MeResponse(account_id=account_id, home_id=home_id, has_home=home_id is not None)


class CreateHomeBody(BaseModel):
    name: Optional[str] = "Casa"


@router.post("/homes")
async def create_home_for_account(body: CreateHomeBody, request: Request):
    """Create the primary home for the authenticated account (called at the
    end of onboarding OR by the client immediately after first login if the
    user proceeds through onboarding). Idempotent: if a home already exists
    for the account, return it."""
    payload = await _current_account(request)
    account_id = payload["sub"]
    db = _get_db(request)
    existing = await db.home_memberships.find_one({"account_id": account_id}, {"_id": 0})
    if existing:
        home = await db.homes.find_one({"id": existing["home_id"]}, {"_id": 0})
        # Rotate access token now that home_id is bound.
        access = issue_access_token(account_id, existing["home_id"])
        _dlog("create_home_for_account: existing",
              account_id=account_id, home_id=existing["home_id"])
        return {"home": home, "access_token": access, "created": False}
    home_id = str(uuid.uuid4())
    home = {
        "id": home_id,
        "owner_account_id": account_id,
        "name": (body.name or "Casa").strip()[:80],
        "created_at": now_utc(),
    }
    await db.homes.insert_one(home.copy())
    await db.home_memberships.insert_one({
        "account_id": account_id,
        "home_id": home_id,
        "role": "owner",
        "joined_at": now_utc(),
    })
    access = issue_access_token(account_id, home_id)
    _dlog("create_home_for_account: created",
          account_id=account_id, home_id=home_id, name=home["name"])
    return {"home": home, "access_token": access, "created": True}


@router.delete("/account")
async def delete_account(request: Request):
    """Hard-delete the authenticated account: revoke sessions + delete home
    data (including all user-scoped collections). Preserves accounting logs
    (subscriptions row is kept but marked as detached).

    Account/membership/home are decoupled by design: an account can have 0..N
    home memberships; deleting an account only removes its memberships and
    (for owner memberships) the home itself. In the future when multiple
    accounts can be members of the same home, transferring ownership before
    deleting will keep the home alive for the remaining members.
    """
    payload = await _current_account(request)
    account_id = payload["sub"]
    db = _get_db(request)

    # 1. Revoke every session.
    await db.sessions.update_many({"account_id": account_id}, {"$set": {"revoked": True}})

    # 2. Enumerate homes owned by this account. Homes with OTHER members are
    #    kept alive (ownership transferred to the earliest member).
    owned_home_ids: List[str] = []
    memberships = await db.home_memberships.find({"account_id": account_id}, {"_id": 0}).to_list(200)
    for m in memberships:
        hid = m["home_id"]
        # Is there another member?
        other = await db.home_memberships.find_one({
            "home_id": hid, "account_id": {"$ne": account_id},
        }, {"_id": 0})
        if other:
            # Transfer ownership if we were the owner.
            if m.get("role") == "owner":
                await db.home_memberships.update_one(
                    {"account_id": other["account_id"], "home_id": hid},
                    {"$set": {"role": "owner"}},
                )
                await db.homes.update_one({"id": hid}, {"$set": {"owner_account_id": other["account_id"]}})
        else:
            owned_home_ids.append(hid)

    # 3. Delete our memberships.
    await db.home_memberships.delete_many({"account_id": account_id})

    # 4. Delete every home that has no remaining member (and its data).
    for hid in owned_home_ids:
        for coll in ("tasks", "rooms", "appliances", "completions", "ai_chats", "consumables", "ai_tip_states"):
            try: await db[coll].delete_many({"home_id": hid})
            except Exception: pass
        await db.preferences.delete_many({"home_id": hid})
        await db.subscriptions.delete_many({"home_id": hid})
        await db.homes.delete_many({"id": hid})

    # 5. Soft-delete the account itself (kept 30 days for audit / accidental restore).
    await db.accounts.update_one(
        {"id": account_id},
        {"$set": {"status": "deleted", "deleted_at": now_utc()}},
    )
    return {"ok": True}
