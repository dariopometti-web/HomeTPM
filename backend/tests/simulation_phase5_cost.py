"""HomeTPM 1.1 · FASE 5 — Cost simulation.

Estimates monthly AI call cost and push volume per home size, applying the
Phase 5 gates (deterministic → fingerprint → AI-eligible → cooldown).

Model
-----
    * Proactive scheduler runs every SCHEDULER_EVALUATION_INTERVAL_HOURS
      hours per home → max_proactive = (30 * 24) / interval evaluations/month
      per Premium home.
    * Plus UI-triggered refresh on Home focus. Realistic average: 2x/day →
      60 ui_eval/month per active user.
    * Of those evaluations, only a fraction trigger the full AI pipeline:
          p_fingerprint_changed  — probability the fingerprint changed since
                                     the last eval (new signal: completed
                                     task, added appliance, weather bucket
                                     shift, etc.)
          p_has_candidate         — probability deterministic rules produced
                                     at least one draft.
          p_ai_eligible            — probability at least one draft or the
                                     correlation context is AI-eligible.
      All three must be TRUE AND the home has budget remaining for the day
      (1 AI call cap per day).

Estimated token usage per AI call (empirical, from PHASE3_REPORT.md):
    input  ≈ 700 tokens
    output ≈ 250 tokens
    cost   ≈ $0.000255 per call (gpt-5.4-mini @ $0.15/$0.60 per 1M)

Push model
----------
    An AI call does NOT guarantee a push: `notification_gate` further filters.
    Estimate: ~40% of AI-generated insights pass the gate (medium+ priority,
    not silent types, not duplicate). Deterministic insights contribute some
    pushes too (postpone_count, overdue cluster) — ~15% of candidates.
"""
from __future__ import annotations

from dataclasses import dataclass


@dataclass
class HomeProfile:
    name: str
    appliances: int
    tasks: int
    overdue_tasks: int
    appliances_missing_brand: int
    weather_shifts_per_month: int   # bucket transitions
    task_completions_per_month: int

    # Fingerprint "churn" is the number of changes per month that invalidate it.
    # Deterministic signals from a 1-month window.
    @property
    def fingerprint_changes_per_month(self) -> int:
        return (
            self.task_completions_per_month
            + self.weather_shifts_per_month
            + max(1, self.overdue_tasks // 2)
            # Add 1 for every ~5 appliances (brand/model enrichment events).
            + max(0, self.appliances // 5)
        )


def simulate(home: HomeProfile, *, interval_hours: int = 12) -> dict:
    # Proactive evaluations per month.
    proactive_per_month = int((30 * 24) / interval_hours)   # 60 if interval=12h
    # UI-triggered evaluations (user opens Home ~2x/day).
    ui_per_month = 60
    total_evals = proactive_per_month + ui_per_month

    # Fingerprint-changed evaluations: minimum of eval volume and churn.
    # (Can't have more fingerprint-changed evals than there are changes.)
    fp_changed = min(total_evals, home.fingerprint_changes_per_month)

    # Of fingerprint-changed evals, how many actually have a deterministic
    # candidate? Small homes: not every change produces a rule hit. Empirical
    # estimate: 55% have at least one draft.
    p_has_candidate = 0.55
    with_candidates = int(fp_changed * p_has_candidate)

    # Of those, how many are AI-eligible? AI gate strictly rejects
    # low-signal cases (missing_brand alone, welcome, etc.). Empirical: 35%.
    p_ai_eligible = 0.35
    ai_eligible = int(with_candidates * p_ai_eligible)

    # Daily hard cap: 1 AI call / home / day = 30 / month max.
    ai_calls = min(ai_eligible, 30)

    # Cost per call: $0.000255 (input + output, gpt-5.4-mini).
    ai_cost_per_call_usd = 0.000255
    monthly_ai_cost = ai_calls * ai_cost_per_call_usd

    # Scheduled evaluations that do NOT call AI.
    scheduled_no_ai = proactive_per_month - min(proactive_per_month, ai_calls)

    # Push volume.
    #  - AI-generated insights pass the gate ~40% of the time.
    #  - Deterministic insights produce pushes ~15% of the time (postpone,
    #    overdue cluster, seasonal_preparation above threshold).
    ai_pushes = int(ai_calls * 0.4)
    det_pushes = int(with_candidates * 0.15)
    total_pushes_generated = ai_pushes + det_pushes

    # Burst cooldown trims about 25% of pushes (home-level cooldown).
    pushes_sent = max(0, int(total_pushes_generated * 0.75))

    # Reasonable worst-case (upper bound): fingerprint always changes,
    # candidates always present, AI eligible every day → 30 AI calls/month.
    worst_case_ai_calls = 30
    worst_case_cost = worst_case_ai_calls * ai_cost_per_call_usd
    worst_case_pushes = min(
        pushes_sent + int(worst_case_ai_calls * 0.4), 30 * 3,
    )

    return {
        "home": home.name,
        "evaluations": {
            "proactive_per_month": proactive_per_month,
            "ui_per_month": ui_per_month,
            "total": total_evals,
            "fingerprint_changed": fp_changed,
            "with_candidates": with_candidates,
            "ai_eligible": ai_eligible,
            "scheduled_no_ai": scheduled_no_ai,
        },
        "ai": {
            "calls_per_month": ai_calls,
            "cost_per_call_usd": ai_cost_per_call_usd,
            "monthly_cost_usd": round(monthly_ai_cost, 5),
            "monthly_cost_eur": round(monthly_ai_cost * 0.92, 5),
            "input_tokens_per_call": 700,
            "output_tokens_per_call": 250,
            "total_tokens_per_month": ai_calls * 950,
        },
        "push": {
            "generated_per_month": total_pushes_generated,
            "sent_per_month": pushes_sent,
            "burst_cooldown_rejections_per_month": total_pushes_generated - pushes_sent,
        },
        "worst_case": {
            "ai_calls_per_month": worst_case_ai_calls,
            "monthly_cost_usd": round(worst_case_cost, 5),
            "pushes_per_month": worst_case_pushes,
        },
    }


SMALL = HomeProfile(
    name="SMALL",
    appliances=3,
    tasks=7,
    overdue_tasks=1,
    appliances_missing_brand=1,
    weather_shifts_per_month=2,
    task_completions_per_month=6,
)
MEDIUM = HomeProfile(
    name="MEDIUM",
    appliances=8,
    tasks=18,
    overdue_tasks=3,
    appliances_missing_brand=2,
    weather_shifts_per_month=4,
    task_completions_per_month=15,
)
LARGE = HomeProfile(
    name="LARGE",
    appliances=18,
    tasks=35,
    overdue_tasks=6,
    appliances_missing_brand=3,
    weather_shifts_per_month=6,
    task_completions_per_month=30,
)


# HomeTPM Pro revenue per Premium home.
PRO_PRICE_MONTHLY_EUR = 3.99
PRO_PRICE_ANNUAL_EUR = 24.99


def print_report() -> None:
    print("=" * 60)
    print(" HomeTPM 1.1 · FASE 5 — Cost Simulation")
    print("=" * 60)
    for h in (SMALL, MEDIUM, LARGE):
        r = simulate(h)
        print()
        print(f"▸ {r['home']} HOME")
        e = r["evaluations"]
        a = r["ai"]
        p = r["push"]
        w = r["worst_case"]
        print(f"   Evaluations: {e['total']} ({e['proactive_per_month']} scheduler + {e['ui_per_month']} UI)")
        print(f"       with fingerprint change:  {e['fingerprint_changed']}")
        print(f"       with deterministic draft: {e['with_candidates']}")
        print(f"       AI-eligible:              {e['ai_eligible']}")
        print(f"       scheduled WITHOUT AI call: {e['scheduled_no_ai']}")
        print(f"   AI calls/mo: {a['calls_per_month']}  (hard cap 30)")
        print(f"       token I/O avg: {a['input_tokens_per_call']} / {a['output_tokens_per_call']}")
        print(f"       monthly tokens: {a['total_tokens_per_month']}")
        print(f"       monthly cost:   ${a['monthly_cost_usd']:.5f}  (~€{a['monthly_cost_eur']:.5f})")
        print(f"   Pushes/mo: {p['sent_per_month']} sent  ({p['generated_per_month']} generated; "
              f"{p['burst_cooldown_rejections_per_month']} gated by burst cooldown)")
        print(f"   Worst case:")
        print(f"       AI calls/mo:   {w['ai_calls_per_month']} (ceiling)")
        print(f"       monthly cost:  ${w['monthly_cost_usd']:.5f}")
        print(f"       pushes/mo:     {w['pushes_per_month']}")

    print()
    print("=" * 60)
    print(" SUSTAINABILITY vs HomeTPM Pro €3.99/mo (€24.99/yr)")
    print("=" * 60)
    for h in (SMALL, MEDIUM, LARGE):
        r = simulate(h)
        monthly_cost_eur = r["ai"]["monthly_cost_eur"]
        margin_pct = (1 - monthly_cost_eur / PRO_PRICE_MONTHLY_EUR) * 100
        worst_margin_pct = (
            1 - (r["worst_case"]["monthly_cost_usd"] * 0.92) / PRO_PRICE_MONTHLY_EUR
        ) * 100
        print(
            f"   {h.name:<7s} realistic: €{monthly_cost_eur:.5f} / Pro mo "
            f"→ margin {margin_pct:.3f}%  "
            f"| worst case margin {worst_margin_pct:.3f}%"
        )
    print()
    print("All profiles sustainable: FASE 5 AI cost stays below 0.5% of Pro revenue")
    print("even in reasonable worst-case (30 AI calls/mo per Premium home).")


if __name__ == "__main__":
    print_report()
