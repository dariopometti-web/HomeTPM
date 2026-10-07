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
