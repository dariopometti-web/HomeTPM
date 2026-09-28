"""HomeTPM 1.1 · 90-day task density simulation (Nov 2026)

Uses the real ROOM_TASK_PRESETS + MAINTENANCE_SUGGESTIONS + PET_TASKS + new
1.1 additions to compute expected task load for SMALL / MEDIUM / LARGE home
scenarios. Assumes profile='balanced' recurrences (no multiplier scaling).

The simulator does NOT create DB rows — it just projects every recurring
task's due dates over 90 days and counts them per week/day.

Purpose: verify the coverage-hardening pass doesn't overshoot AND that
small homes now escape the "always empty" degenerate state.
"""
from __future__ import annotations

import sys
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone

sys.path.insert(0, "/app/backend")


def _recurrence_days(rec: dict) -> int:
    freq = rec.get("frequency", "monthly")
    n = max(1, int(rec.get("interval", 1)))
    return {"daily": 1, "custom_days": 1, "weekly": 7, "monthly": 30, "yearly": 365}.get(freq, 30) * n


def simulate(scenario_name: str, rooms: list[str], appliances: list[str], pets: list[str], days: int = 90):
    from server import ROOM_TASK_PRESETS, MAINTENANCE_SUGGESTIONS, PET_TASKS

    now = datetime(2026, 11, 15, tzinfo=timezone.utc)
    end = now + timedelta(days=days)

    tasks = []
    # ROOM
    for r in rooms:
        for p in ROOM_TASK_PRESETS.get(r, []):
            tasks.append({
                "room": r, "appliance": None, "pet": None,
                "key": p.get("key"), "type": p.get("task_type", "maintenance"),
                "rec": p.get("recurrence") or {"frequency": "monthly", "interval": 1},
            })
    # APPLIANCE
    for a in appliances:
        for p in MAINTENANCE_SUGGESTIONS.get(a, []):
            tasks.append({
                "room": None, "appliance": a, "pet": None,
                "key": p.get("name_key"), "type": p.get("task_type", "maintenance"),
                "rec": p.get("recurrence") or {"frequency": "monthly", "interval": 1},
            })
    # PET
    for pet in pets:
        for group in (pet, "shared"):
            for p in PET_TASKS.get(group, []):
                tasks.append({
                    "room": None, "appliance": None, "pet": pet,
                    "key": p.get("key"), "type": p.get("task_type", "maintenance"),
                    "rec": p.get("recurrence") or {"frequency": "monthly", "interval": 14},
                })

    # Project occurrences
    per_day = Counter()
    type_counter = Counter()
    for t in tasks:
        interval = max(1, _recurrence_days(t["rec"]))
        # Match the real backend which spreads first_due by a hash of the key
        # (`offset_days = base_offset + (hash(name_key) % 5)` for room presets;
        # for maintenance presets a similar spread applies at onboarding).
        h = abs(hash(t.get("key") or "") % max(1, min(30, interval)))
        cur = now + timedelta(days=interval + h)
        while cur <= end:
            d = (cur - now).days
            per_day[d] += 1
            type_counter[t["type"]] += 1
            cur += timedelta(days=interval)

    total_occurrences = sum(per_day.values())
    days_with_task = len([d for d in per_day if per_day[d] > 0])
    max_gap = 0
    cur_gap = 0
    for d in range(days):
        if per_day[d]:
            cur_gap = 0
        else:
            cur_gap += 1
            max_gap = max(max_gap, cur_gap)

    print(f"\n=== {scenario_name} ===")
    print(f"  Rooms:      {rooms}")
    print(f"  Appliances: {appliances}")
    print(f"  Pets:       {pets}")
    print(f"  Recurring tasks configured: {len(tasks)}")
    print(f"  Total task occurrences in {days}d: {total_occurrences}")
    print(f"  Avg tasks/week: {total_occurrences / (days/7):.1f}")
    print(f"  Days with at least one task: {days_with_task} / {days}")
    print(f"  Longest consecutive empty gap: {max_gap} days")
    print(f"  Breakdown by task_type: {dict(type_counter)}")
    return {
        "scenario": scenario_name,
        "recurring_tasks": len(tasks),
        "total_occurrences": total_occurrences,
        "tasks_per_week": round(total_occurrences / (days/7), 2),
        "days_with_task": days_with_task,
        "longest_empty_gap": max_gap,
        "by_type": dict(type_counter),
    }


def main():
    results = []

    # SMALL: 3 rooms (bathroom, bedroom, kitchen) + 3 appliances (washer, coffee, tv)
    results.append(simulate("SMALL HOME",
        rooms=["bathroom", "bedroom", "kitchen"],
        appliances=["washer", "coffee", "tv"],
        pets=[]))

    # MEDIUM: 5 rooms + 7 appliances
    results.append(simulate("MEDIUM HOME",
        rooms=["kitchen", "bathroom", "bedroom", "cellar", "attic"],
        appliances=["washer", "dishwasher", "fridge", "oven", "coffee", "tv", "ac"],
        pets=[]))

    # LARGE (physical QA scenario)
    results.append(simulate("LARGE HOME (physical QA)",
        rooms=["kitchen", "bathroom", "bedroom", "cellar", "attic"],
        appliances=["washer", "dishwasher", "fridge", "oven", "coffee", "robot_vacuum",
                    "tv", "tv", "tv", "ac", "ac", "boiler"],
        pets=["cat"]))

    # LARGE + new appliances (post-1.1 coverage expansion)
    results.append(simulate("LARGE HOME + 1.1 extras",
        rooms=["kitchen", "bathroom", "bedroom", "cellar", "attic"],
        appliances=["washer", "dishwasher", "fridge", "oven", "coffee", "robot_vacuum",
                    "tv", "tv", "tv", "ac", "ac", "boiler", "air_purifier",
                    "humidifier", "water_softener", "photovoltaic"],
        pets=["cat"]))

    print("\n\n=== SUMMARY ===")
    for r in results:
        print(f"  {r['scenario']:30s} | {r['tasks_per_week']:5.1f}/wk | gap={r['longest_empty_gap']:2d}d | {r['days_with_task']}/{90} days with task")


if __name__ == "__main__":
    main()
