# B7 — Progressive Home Knowledge — DESIGN FINALE (post user approval, Jun 2026)

**Status:** ✅ APPROVATO (6 field, utility rules corretti, distinzione UNKNOWN vs declined)
**Guardrail:** zero Publish/deploy/build/submission/push reali/RevenueCat/AI model/SIWA/JWT changes.

---

## 1. Schema Mongo — `household_context`

```
{
  _id: ObjectId,
  home_id: str,               # tenant isolation
  account_id: str,
  field_key: str,             # one of: most_used_room_id, outdoor_spaces,
                              # daytime_home_presence, winter_target_temp,
                              # home_ventilation_habit, heating_type
  value: any | null,          # null = UNKNOWN (natural state)
  state: "unknown" | "answered" | "declined" | "cleared",
                              # - unknown: never asked, never offered
                              # - answered: user provided value
                              # - declined: user explicitly chose "Preferisco non dirlo"
                              # - cleared: user removed answer in Settings
  last_asked_at: ISODate | null,
  last_answered_at: ISODate | null,
  dismissed_count: int,
  updated_by: "user" | "settings_clear",
  created_at: ISODate,
  updated_at: ISODate,
}
# Unique index: {home_id, field_key}
```

**UNKNOWN vs DECLINED vs CLEARED semantics**
- `state == "unknown"`  → may be asked when context triggers it.
- `state == "declined"` → NEVER asked again (user explicit choice to skip).
- `state == "cleared"`  → may be asked again only after `cooldown_after_clear_days=90`.
- `state == "answered"` → fully usable by rules; may be re-asked only after `cooldown_after_answer_days=180` and only if a new rule would benefit from a fresher answer (NOT implemented in v1 — reserved).

Rules consume ONLY `state == "answered"`. `unknown`, `declined`, `cleared` are all treated as "no signal available" by the rules engine (HomeTPM does NOT infer or guess).

---

## 2. The 6 Fields

### 2.1 `most_used_room_id` ✅ APPROVED
- **Type:** `string(room.id)`
- **IT:** "In quale stanza passate più tempo durante il giorno?"
- **EN:** "Which room do you spend the most time in during the day?"
- **UI:** chip list (user's existing rooms), single-select + "Preferisco non dirlo"
- **Rule enabled by this answer:** `rule_room_vacuum_cadence_adjust` — if answered room is `living/kitchen/office` → suggestion engine may propose vacuum 2×/week for that room (vs default 1×). If `bedroom/studio` → inverse. Default behaviour unchanged if `unknown/declined`.
- **Settings:** "La stanza che vivete di più" (editable, removable).

### 2.2 `outdoor_spaces` ✅ APPROVED (multi-select)
- **Type:** `List[str]` with canonical values: `balcony`, `terrace`, `garden`, `courtyard`, `none`
- **IT:** "Hai spazi esterni a casa? (puoi sceglierne più di uno)"
- **EN:** "Do you have outdoor spaces? (you can pick more than one)"
- **UI:** multi-select checklist. "Nessuno" is mutually exclusive with the others.
- **Rule enabled:**
  - `rule_outdoor_suggestions_gate` — if `none` AND no corresponding Room exists → DO NOT propose irrigation/lawn-mower/hedge-trimmer suggestions.
  - Combined with existing `rooms[garden|pool|terrace|balcony]` to double-check (user may have declared outdoor_spaces but no Room, or vice versa). The source of truth is Room → outdoor_spaces is a **supplement**, not an override.
- **Settings:** "Spazi esterni" (editable, multi-select).

### 2.3 `daytime_home_presence` ✅ APPROVED (replaces works_from_home)
- **Type:** enum `rarely` | `some_hours` | `often`
- **IT:** "Durante il giorno c'è solitamente qualcuno in casa?"
- **EN:** "During the day, is someone usually at home?"
- **Risposte UI:** 3 chip IT: `Quasi mai` / `Alcune ore` / `Spesso`
- **Rule enabled:** `rule_notification_window_hint` — informs scheduler that mid-morning suggestions have higher relevance when `often`. Pure additive filter on existing quiet hours; does not override anything.
- **Settings:** "Presenza diurna in casa" (editable, removable).

### 2.4 `winter_target_temp` ✅ APPROVED (seasonal/contextual)
- **Type:** `int` 16–24 (°C)
- **IT:** "Che temperatura preferisci in casa d'inverno?"
- **EN:** "What indoor temperature do you prefer in winter?"
- **UI:** stepper 16-24 + "Preferisco non dirlo"
- **When asked:** ONLY when `season == "winter"` AND user has a heating generator appliance (`boiler` / `heat_pump` / `fireplace` / `wood_stove`) AND no answer yet.
- **Rule enabled:** `rule_heating_comfort_hint` (Premium Discover, rank 8) — enables the AI to generate a comfort/savings observation when weather outdoor is much warmer than target. Deterministic path never generates it directly; it's an *AI enabler*, not an auto-rule.
- **Settings:** "Comfort invernale" (editable, removable).

### 2.5 `home_ventilation_habit` ✅ APPROVED (with CORRECTED utility rules)
- **Type:** enum `rarely` | `occasional` | `daily`
- **IT:** "Quanto spesso arieggi la casa aprendo le finestre?"
- **EN:** "How often do you air out your home by opening windows?"
- **UI:** 3 chip IT: `Raramente` / `Qualche volta` / `Ogni giorno`
- **Utility rules (CORRECTED — only when WeatherContext has REAL signal, no proxy inferences):**

  | Combined with | Decision that changes |
  |---|---|
  | `rarely` + season == `winter` + WeatherContext.humidity ≥ 70 (real signal) | enables suggestion `anti_condensation_morning_vent` (3-5 min morning airing to prevent condensation). NOT emitted otherwise. |
  | `daily` + WeatherContext.pollen_bucket in {`high`, `very_high`} (real signal) | enables suggestion `pollen_window_closed_hours` (keep windows closed 10-16). NOT emitted otherwise. |
  | `daily` + WeatherContext.heat_bucket == `heatwave` (real signal, temp ≥ 32°C) | enables suggestion `night_only_ventilation_heatwave`. NOT emitted otherwise. |

  **Explicitly NOT USED:** `outdoor_spaces == none`, cooking inference, or any proxy for ventilation feasibility. If WeatherContext does not provide the required signal (e.g., pollen bucket is `unknown`), the corresponding rule is simply **not evaluated**.

  **UNKNOWN stays UNKNOWN**: if user hasn't answered, HomeTPM does NOT emit any of these rules — zero inference.

- **Settings:** "Abitudine di ventilazione" (editable, removable).

### 2.6 `heating_type` ✅ APPROVED (6th field, emission system only)

**Taxonomy decision:** HomeTPM already distinguishes the heating **generator** via appliance categories (`boiler`, `heat_pump`, `fireplace`, `wood_stove`). To avoid semantic duplication, `heating_type` captures the **emission system** (how heat is distributed in the home), which is NOT currently tracked.

- **Type:** enum `radiators` | `underfloor` | `fan_coil` | `air_only` | `other` | `unknown`
  - `radiators` = termosifoni / caloriferi
  - `underfloor` = pavimento radiante / impianto a pavimento
  - `fan_coil` = ventilconvettori (fan coil units)
  - `air_only` = sistema solo ad aria (es. pompa di calore split senza impianto idronico)
  - `other` = altro / impianto non standard
  - `unknown` = treated as declined
- **IT:** "Come viene distribuito il caldo nella tua casa?"
- **EN:** "How is heat distributed in your home?"
- **Risposte UI (IT):** `Termosifoni` / `Pavimento` / `Ventilconvettori` / `Solo aria` / `Altro` / `Preferisco non dirlo`
- **When asked:** ONLY when user has a heating generator appliance (`boiler` / `heat_pump` / `fireplace` / `wood_stove`) AND `heating_type` state == `unknown` AND season in {`autumn`, `winter`}.
- **Rule enabled:**
  - `rule_radiator_bleed_season` — if `heating_type == radiators` AND month in {Oct, Nov} AND user has `boiler` appliance → suggestion `bleed_radiators_pre_winter` (bleed radiators before heating season). Deterministic. NOT emitted otherwise.
  - `rule_underfloor_filter_check` — if `heating_type == underfloor` AND user has `heat_pump` appliance AND month in {Sep, Oct} → suggestion `check_underfloor_manifold`. NOT emitted otherwise.
  - `rule_fan_coil_filter_season` — if `heating_type == fan_coil` AND month in {Oct, Nov} AND user has heat_pump or boiler → suggestion `clean_fan_coil_filters`. NOT emitted otherwise.
- **Settings:** "Tipo di riscaldamento" (editable, removable).

---

## 3. Resolver integration — Family 7 PROGRESSIVE_KNOWLEDGE

```python
# In intelligence_engine.select_daily_action(), inside Family 7 slot.
# Executes ONLY if ranks 1-6 all produced NOTHING.

candidate_fields = _select_progressive_candidate(ctx)
# Returns at most ONE field_key, or None.
# Selection logic:
#   1. Build the set of "contextually-useful" fields right now (not every
#      field is contextual every day — see per-field "When asked" rules).
#   2. Filter out any field whose state != "unknown" (except "cleared" + 90d).
#   3. Filter out any field whose last_asked_at within cooldown (14 days).
#   4. Filter out any field whose dismissed_count >= 3.
#   5. If no fields pass → return None → fall through to Family 8/9.
#   6. If 1+ fields pass → pick ONE by stable priority order:
#      a. heating_type (critical for maintenance)
#      b. outdoor_spaces (gates many suggestions)
#      c. most_used_room_id (improves cadence)
#      d. daytime_home_presence (improves push windowing)
#      e. home_ventilation_habit (enables weather-combined rules)
#      f. winter_target_temp (comfort/AI enabler, lowest utility until AI pipeline reads it)
```

**Daily Action card for progressive_knowledge:**
- `family: "progressive_knowledge"`
- `title`: localised "Una domanda veloce" / "A quick question"
- `subtitle`: the question itself (IT/EN)
- `cta_label`: "Rispondi" / "Answer"
- `cta_action`: `{"type": "open_knowledge_question", "target_id": field_key}`

Opening the CTA pushes `/intelligence/question/{field_key}` which is a dedicated full-screen (modal presentation) that renders the correct input UI (single-chip, multi-chip, stepper) and submits via `POST /api/household-context/{field_key}`. The question is NEVER rendered inline inside Casa Oggi (prevents a questionnaire feel).

**Guardrail: at most ONE progressive-knowledge card per home per 14 days.** Even if the resolver falls to Family 7 again before the cooldown elapses, no card is shown (resolver falls through to Family 8/9). This prevents the "5 consecutive questions after update" scenario.

---

## 4. API Endpoints

```
GET  /api/household-context
     → { fields: [{field_key, value, state, last_answered_at, user_label}, ...] }
     Returns ALL 6 field rows, with state ∈ {unknown, answered, declined, cleared}.
     Used by Settings → Casa panel.

POST /api/household-context/{field_key}
     Body: { "value": any | null, "action": "answer" | "decline" }
     - action="answer" + value provided → sets state=answered, last_answered_at=now, updated_by=user.
     - action="decline" → sets state=declined, dismissed_count++, last_asked_at=now.
     - Both reset `cleared` to the new state.
     Returns the stored row.

DELETE /api/household-context/{field_key}
     Sets state=cleared, value=null, updated_by=settings_clear.
     Rules will NOT consume this field anymore; may be re-asked after 90 days.

GET  /api/home/today
     (existing) now may return family=progressive_knowledge with target_id=field_key.
```

Routing in frontend:
- CTA → `/intelligence/question/[field_key].tsx` (modal) → render the right input → submit → navigate back.
- Settings → `/settings/casa.tsx` → lista di 6 righe con copy umano, modifica/rimuovi.

---

## 5. UX constraints (user-approved)

- ✅ One question at a time. Never a questionnaire.
- ✅ Only shown when the resolver falls to Family 7 (nothing more urgent).
- ✅ Only shown when the field is actually useful in the current context (per-field "When asked" rules).
- ✅ Cooldown ≥14 days between progressive-knowledge cards (not between questions — between any card of this family).
- ✅ Max 3 consecutive declines on a field → never asked again that way (user can still fill it from Settings).
- ✅ Does NOT dominate Casa Oggi: priority rank 7, below safety/maintenance/weather/quick/check/optimize.
- ✅ Settings → "Casa" surface uses human copy, not technical field names.
- ✅ UNKNOWN and declined are semantically distinct; rules consume only `answered`.
- ✅ Removal (cleared) → treated as "no signal", NOT inferred as confirmed.
- ✅ Zero AI calls. Zero cost. 100% deterministic (except winter_target_temp which is an *enabler* for an existing AI Discover rule).

---

## 6. Settings → Casa (new screen)

Path: `/settings/casa`
Entry point: new row in Settings `t('settings.casa_knowledge')` → "Quello che HomeTPM sa della tua casa".

Human-copy layout:
```
Quello che HomeTPM sa della tua casa

Ci aiuta a darti consigli più utili senza chiederti troppo. Puoi modificare
o rimuovere qualsiasi informazione in qualunque momento.

┌─────────────────────────────────────┐
│ La stanza che vivete di più         │
│ Soggiorno                      ✎ 🗑  │
└─────────────────────────────────────┘
┌─────────────────────────────────────┐
│ Spazi esterni                       │
│ Balcone, Terrazzo              ✎ 🗑  │
└─────────────────────────────────────┘
┌─────────────────────────────────────┐
│ Presenza diurna in casa             │
│ Alcune ore                     ✎ 🗑  │
└─────────────────────────────────────┘
┌─────────────────────────────────────┐
│ Comfort invernale                   │
│ Non ancora detto                  +  │  ← tap to add
└─────────────────────────────────────┘
┌─────────────────────────────────────┐
│ Abitudine di ventilazione           │
│ Non ancora detto                  +  │
└─────────────────────────────────────┘
┌─────────────────────────────────────┐
│ Tipo di riscaldamento               │
│ Preferisco non dirlo              +  │  ← user declined earlier, can still add
└─────────────────────────────────────┘
```

Tap `✎` → modal with the appropriate input UI, allows editing.
Tap `🗑` → confirm dialog ("Dimentica questa informazione?") → DELETE endpoint → row shows "Non ancora detto" + `+`.

---

## 7. Rollout plan (user-approved)

1. **Phase 7A (this iteration):**
   - Create `household_context` collection with unique index.
   - Add 3 API endpoints (`GET` list, `POST` answer, `DELETE` clear).
   - Add `_select_progressive_candidate()` in `intelligence_engine.py` and wire into Family 7 slot of `select_daily_action()`.
   - Wire the new DailyAction `family=progressive_knowledge` + CTA type `open_knowledge_question` in CasaOggiCard.
   - Create `/intelligence/question/[field_key].tsx` dynamic modal route.
   - Create `/settings/casa.tsx` + new entry row in Settings.
   - Add rules consuming the 6 fields (gated behind `state==answered`).
   - i18n keys IT/EN for all strings.
   - Backend pytest regression. Frontend lint. Playwright screenshots.

2. **Freeze 1.1 scope after Phase 7A.** No new features until bug/regression requests.

---

## 8. Why `appliance_use_frequency` is NOT here

As user requested, appliance-level frequency belongs on the Appliance entity (`appliance_usage_frequency` or equivalent progressive-knowledge per device). This is scoped out of B7 and remains out of `household_context`. The 6 fields above are all **home-level** context.

---

## 9. Guardrails (final, invariants)

- Zero publish, zero deploy, zero build, zero push reale, zero submission.
- Zero RevenueCat/pricing changes, zero AI model/provider changes, zero SIWA/JWT changes.
- Zero destructive migration: new collection only, no backfill of existing data.
- Zero AI calls in B7 code paths (winter_target_temp is a passive enabler for an already-existing Premium AI rule, not a new call).
- All strings pre-localised server-side (same discipline as Pass 3 A2/A3).
- All field writes are tenant-scoped (`home_id` match).
