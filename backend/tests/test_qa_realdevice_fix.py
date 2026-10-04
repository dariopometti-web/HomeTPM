"""QA Jun 2026 — targeted regression for the real-device fix pass.

Covers only the backend changes introduced by this iteration:
- /admin/reset-demo now accepts both `owner` and `admin` roles
- /admin/reset-demo now wipes the full home-scoped collection set
- /account/reset-home exists and does NOT re-seed demo content
- HOME_SCOPED_COLLECTIONS covers every known home-scoped collection

Pure logic probes — no HTTP, no real auth.
"""
import os, sys
sys.path.insert(0, "/app/backend")
os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "homeflow_pro_qa_fix_tests")

PASS, FAIL = [], []
def ok(n): PASS.append(n); print(f"  ✓ {n}")
def fail(n, d): FAIL.append((n, d)); print(f"  ✗ {n}: {d}")

import server

# =====================================================================
# [1] HOME_SCOPED_COLLECTIONS exists and includes every B7-era collection
# =====================================================================
print("\n[1] HOME_SCOPED_COLLECTIONS list completeness")

required = {
    "tasks", "completions", "rooms", "appliances",
    # The 4 B7-era / intelligence collections that were MISSING before
    # the fix — their orphaned data was the "ghost overdue" source.
    "suggestions", "home_insights", "intelligence_state", "household_context",
    # Other home-scoped ones that must be purged on a full reset.
    "consumables", "home_configurations",
    # AI local caches (opt-in, home-scoped — safe to wipe).
    "ai_chats", "ai_daily_advice", "ai_tip_states",
}
actual = set(server.HOME_SCOPED_COLLECTIONS)
missing = required - actual
if not missing:
    ok(f"all {len(required)} required home-scoped collections listed")
else:
    fail("missing-collections", missing)

# Guard: must NOT include non-home-scoped collections.
forbidden = {"accounts", "sessions", "subscriptions", "rc_events",
             "home_memberships", "homes", "preferences"}
leaked = forbidden & actual
if not leaked:
    ok("no account-scoped collection leaked into the wipe list")
else:
    fail("leaked-account-scope", leaked)


# =====================================================================
# [2] /admin/reset-demo endpoint registered and NOT gated by IS_DEV_ENV
# =====================================================================
print("\n[2] /admin/reset-demo route")

# server exposes `app` (FastAPI); check through its routes which prefix /api
all_paths = [getattr(r, "path", "") for r in server.app.routes]
if "/api/admin/reset-demo" in all_paths:
    ok("/api/admin/reset-demo registered")
else:
    fail("reset-demo-route", f"not found among {len(all_paths)} routes")

# Inspect the function source to confirm the IS_DEV_ENV gate was removed
# AND that owner/admin are both accepted.
src = __import__("inspect").getsource(server.reset_demo)
if "IS_DEV_ENV" not in src:
    ok("reset_demo no longer gated by IS_DEV_ENV")
else:
    fail("reset-demo-dev-gate", "still present")

if '"owner"' in src and '"admin"' in src:
    ok("reset_demo accepts owner AND admin roles")
else:
    fail("reset-demo-roles", "owner/admin not both accepted")


# =====================================================================
# [3] /account/reset-home endpoint exists and does NOT re-seed
# =====================================================================
print("\n[3] /account/reset-home route")

if "/api/account/reset-home" in all_paths:
    ok("/api/account/reset-home registered")
else:
    fail("reset-home-route", f"not found among {len(all_paths)} routes")

src = __import__("inspect").getsource(server.account_reset_home)
if "seed_if_empty" not in src:
    ok("reset_home does NOT call seed_if_empty (no demo reseed)")
else:
    fail("reset-home-reseed", "unexpected seed call")

if '"owner"' in src and '"admin"' in src:
    ok("reset_home accepts owner AND admin")
else:
    fail("reset-home-roles", "roles missing")


# =====================================================================
# [4] _wipe_home_scoped_data is tenant-scoped
# =====================================================================
print("\n[4] _wipe_home_scoped_data tenant-safety")

src = __import__("inspect").getsource(server._wipe_home_scoped_data)
# Must build a tenant filter and must NOT use {} as a filter anywhere.
if "{\"home_id\": home_id}" in src or 'tenant = {"home_id": home_id}' in src:
    ok("_wipe_home_scoped_data builds a tenant-scoped filter")
else:
    fail("wipe-tenant", "filter not visible in source")

if "delete_many({})" not in src and "delete_many(filter={})" not in src:
    ok("no unscoped delete_many call in the wipe path")
else:
    fail("wipe-unscoped", "unscoped delete leak")

# =====================================================================
print(f"\n{'='*60}")
print(f"QA real-device fix — {len(PASS)} passed, {len(FAIL)} failed")
if FAIL:
    for n, d in FAIL:
        print(f"  ✗ {n}: {d}")
    sys.exit(1)
print("All QA fix checks green ✓")
