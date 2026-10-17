# HomeTPM — Product Requirements (updated Oct 2026)

## Current direction
HomeTPM is an iOS-first premium home-care app.
Health Score V5 (operational-only) is now the single Home Health signal.
Separation of domains is strict:
  • Home Health  = operational state of the KNOWN part of the home.
  • Home Knowledge = how much HomeTPM knows about the home (NOT part of Health).
  • Activity/Statistics = behaviour and historical events (NOT part of Health).

## Health Score V5 (Oct 2026) — implemented
Formula:  score = clamp(0..100, 100 − overdue_penalty − operational_insight_penalty)
Learning:  core_tasks_count == 0 → score=null, status="learning".
Status thresholds: critical<40, attention<75, healthy≥75.

Inputs:
  • CORE overdue tasks — dominant signal, curve 1d→2 … 30d→34, cap 85,
    deep-neglect bump +10 when ≥3 tasks ≥15d late.
  • Home Intelligence insights state=active, whitelist strettamente
    operational (maintenance_question, seasonal_preparation,
    schedule_suggestion priority=high). high=18, medium=6, low=0.
    Cap 30. Insight pointing to an overdue task is suppressed.

Explicitly excluded: streak, consistency, completions, optional tasks,
appliance enrichment, household coverage, suggestions, warranty, premium
tier, engagement, time_spent_min.

## Previously approved items (unchanged)
- First Reveal + Home Hero v12.3 (micro-shift marginRight:10) frozen.
- AI Vision Camera shutter in bottom dock.
- Home Knowledge persistence + i18n fixes.

## Home Intelligence Recovery — Fase 1 (Oct 2026) — implemented (preview)
- P1: `_build_insight_context` reads Premium from scoped `subscriptions` via `_effective_tier` (expiry/lifetime aware, read-only). Gated `not_premium/kill_switch/ai_disabled` no longer stores fingerprint (upgrade path not blocked by `no_change`).
- P4: cycles in Europe/Rome (00:15 / 12:15, DST-aware) via `proactive_scheduler.current_cycle`; cron `15 10,11,22,23 * * *` UTC; home due iff not evaluated since cycle start; post-claim recheck prevents double evaluation by concurrent fires.
- P5: `select_due_homes` sourced from `homes` + membership ($lookup); orphan states ignored (not deleted); progressive batches with `attempted` set, ceiling `SCHEDULER_MAX_BATCHES_PER_RUN` (20) × 25.
- Diagnostics: `scheduler_runs` collection, `GET /api/internal/intelligence/status` (Bearer WEBHOOK_CRON_SECRET), `push_registrations` (token sha256 fingerprint only); `/register-push` returns `registered` bool; frontend push.ts trusts only `registered === true`.
- Tests: `backend/tests/test_home_intel_recovery.py` (+ updated phase5 / p0_cron_fix).
- Fase 2 (Free/Premium matrix): PROPOSED ONLY, awaiting approval.
