# B7 — Progressive Home Knowledge — Proposta dettagliata

**Status:** 🔒 DESIGN ONLY — nulla è implementato o persistito finché non approvi i 5 field.
**Approvazione richiesta:** key/schema, domanda IT/EN, risposte, utilità, decisione concreta, persistence, user-removable.

Ogni field proposto supera il **test di utilità**: "la risposta cambierà realmente qualcosa che HomeTPM potrà fare in futuro?"
Se un field non lo supera, non entra. Se durante lo sviluppo scopriamo che un field non attiva mai regole concrete, lo rimuoviamo.

---

## Collection schema (proposta)

```javascript
// /app/backend — Mongo collection `household_context`
{
  _id: ObjectId,
  home_id: str,                 // tenant isolation (same pattern di tutte le altre)
  account_id: str,
  field_key: str,               // uno dei 5 field_key definiti sotto
  value: any | null,            // null = UNKNOWN (per sempre valido)
  last_asked_at: ISODate | null,// quando è stata l'ultima volta che l'abbiamo chiesto
  last_answered_at: ISODate | null,
  updated_by: 'user' | 'inferred',
  dismissed_count: int,          // # volte l'utente ha skippato
  removed_at: ISODate | null,   // se l'utente ha scelto di dimenticare la risposta
}
// Indice: {home_id, field_key} unique
// GDPR: user-removable via toggle UI → set value=null, removed_at=now()
```

**Priority chain integration:** solo quando il resolver cade a `rank 7` (nessuna safety/maintenance/weather/quick/check/optimize), con triggers:
- `value IS NULL` (mai risposto)
- `last_asked_at IS NULL OR last_asked_at < now - 14 days` (cooldown)
- `dismissed_count < 3` (3 skip consecutivi → stop permanente per quel field)

---

## I 5 field proposti

### 1. `most_used_room_id`
| Spec | Valore |
|---|---|
| **key/schema** | `field_key: "most_used_room_id"`, `value: string(room.id) \| null` |
| **Domanda IT** | "In quale stanza passate più tempo durante il giorno?" |
| **Domanda EN** | "Which room do you spend the most time in during the day?" |
| **Risposte** | lista dinamica delle stanze dell'utente + "Preferisco non dirlo" (= dismissed) |
| **Perché utile** | Molte regole di manutenzione sono weighted-by-usage: una stanza usata quotidianamente accumula polvere/umidità più rapidamente di una stanza ospiti. Oggi trattiamo tutte le stanze uguali, con un bias di soggiorno/cucina/camera cablato in codice. |
| **Decisione concreta che cambia** | `rule_room_vacuum_frequency` (nuovo): se `most_used_room_id = sala` → recurrence vacuum "2 volte/settimana" invece di "1 volta/settimana" (default). Se invece lo studio è most-used mentre il living non lo è → inverti i default. Zero stanze toccate: config invariata. |
| **Persistence** | `household_context`, 1 riga |
| **User removable** | ✅ Toggle in Settings → Casa → "Dimentica le mie preferenze d'uso" |

### 2. `has_outdoor_space`
| Spec | Valore |
|---|---|
| **key/schema** | `field_key: "has_outdoor_space"`, `value: "balcony" \| "terrace" \| "garden" \| "none" \| null` |
| **Domanda IT** | "Hai uno spazio esterno a casa tua?" |
| **Domanda EN** | "Do you have outdoor space at home?" |
| **Risposte** | 4 risposte strutturate + skip |
| **Perché utile** | Oggi i preset `irrigation`, `lawn_mower`, `hedge_trimmer`, `pool_pump` possono apparire anche a chi vive in appartamento senza spazi esterni. L'onboarding chiede `house_type` ma non la presenza concreta di spazi esterni (un appartamento può avere balcone/terrazzo). |
| **Decisione concreta** | **Gatekeeper hard** su `MAINTENANCE_SUGGESTIONS[lawn_mower/hedge_trimmer/irrigation/pool_pump]`: non proporre MAI tasks di queste categorie se `has_outdoor_space = "none"`. Se `= "balcony"` → consenti solo task "piante balcone" (presets futuri), non tagliaerba. Questa è la singola regola più impattante tra i 5 field. |
| **Persistence** | 1 riga |
| **User removable** | ✅ Toggle "Mostra tutti i consigli (ignora spazio esterno)" |

### 3. `works_from_home`
| Spec | Valore |
|---|---|
| **key/schema** | `field_key: "works_from_home"`, `value: "always" \| "hybrid" \| "never" \| null` |
| **Domanda IT** | "Lavori spesso da casa?" |
| **Domanda EN** | "Do you often work from home?" |
| **Risposte** | 3 valori + skip |
| **Perché utile** | Impatta sia la rilevanza delle notifiche (chi è SEMPRE a casa può ricevere push mattutine; chi non c'è mai le riceve nei weekend) sia il tipo di micro-check proposti (chi lavora da casa può fare check nel pomeriggio). Oggi usiamo solo `daily_pace: steady/busy` che è troppo generico. |
| **Decisione concreta** | `rule_push_time_window`: `always` → push 9-18 ok; `hybrid` → push solo 12-14 e 18-22; `never` → push weekend. Rispetta sempre il quiet-hours esistente, questo è un filtro ADDIZIONALE non sostitutivo. |
| **Persistence** | 1 riga |
| **User removable** | ✅ Toggle "Reimposta orari notifica" |

### 4. `appliance_use_frequency` (per singolo appliance, opzionale)
| Spec | Valore |
|---|---|
| **key/schema** | `field_key: "appliance_use_frequency"`, `value: { "<appliance_id>": "daily" \| "weekly" \| "rare" }` |
| **Domanda IT** | "Quanto spesso usi \"{{appliance_name}}\"?" |
| **Domanda EN** | "How often do you use \"{{appliance_name}}\"?" |
| **Risposte** | 3 frequenze + skip |
| **Perché utile** | Due famiglie con stessa lavatrice: una lava 5 volte/settimana, l'altra 1 volta/settimana. Oggi la frequenza manutenzione filtro è la stessa. La domanda VA FATTA solo quando c'è asimmetria chiara (es: un appliance è stato aggiunto 60g fa senza task completati → "rare" probabile). |
| **Decisione concreta** | Moltiplicatore `recurrence_scale` per i preset di quell'appliance: `daily=1.3x` (più frequente), `weekly=1.0x`, `rare=0.6x`. Esempio: filtro cappa daily → `monthly` invece di `every 2 months`. |
| **Persistence** | 1 riga per home_id, value è un oggetto `{appliance_id: frequency}` |
| **Chiede 1 appliance per volta** | SÌ — rank 7 può chiedere al massimo 1 appliance/14g. Priorità: appliance con più task scaduti recenti (probabile uso basso) o nessun task completato (probabile uso alto). |
| **User removable** | ✅ Toggle "Reimposta frequenze d'uso" |

### 5. `winter_target_temp` (comfort preference)
| Spec | Valore |
|---|---|
| **key/schema** | `field_key: "winter_target_temp"`, `value: int (16-24) \| null` |
| **Domanda IT** | "Che temperatura preferisci in casa d'inverno?" |
| **Domanda EN** | "What indoor temperature do you prefer in winter?" |
| **Risposte** | slider 16-24°C + skip |
| **Perché utile** | Abilita suggerimenti stagionali concreti: "Il tuo setpoint è 22°C, questa settimana sarà mite, prova 20°C e risparmierai ~X€/mese". Oggi non abbiamo nessun segnale user-chosen comfort → nessun advice energia personalizzato. |
| **Decisione concreta** | `rule_heating_comfort_advice` (nuovo, Premium Discover rank 8): quando `weather.outdoor_temp - target_temp > 10°C` E `boiler/heat_pump` presenti → generate un "Hai notato…" AI insight sul risparmio potenziale. Deterministic fallback non-AI: solo mostra la temperatura attuale in weather card come riferimento. |
| **Persistence** | 1 riga |
| **User removable** | ✅ Toggle "Reimposta preferenze comfort" |

---

## Flusso UX della domanda

Quando il resolver cade a rank 7, Casa Oggi mostra la domanda come card speciale (NON Task, NON Insight — è una `progressive_knowledge` family specifica):

```
┌─────────────────────────────────┐
│ 💬 UNA DOMANDA VELOCE           │
│                                 │
│ In quale stanza passate         │
│ più tempo durante il giorno?    │
│                                 │
│ ┌────────┐ ┌────────┐ ┌───────┐│
│ │Soggiorno│ │ Cucina │ │ Studio││
│ └────────┘ └────────┘ └───────┘│
│ ┌──────────────────────────┐    │
│ │ Preferisco non dirlo     │    │
│ └──────────────────────────┘    │
└─────────────────────────────────┘
```

Nessun "ricorda la mia scelta" check — la risposta è salvata, modificabile da Settings. Tap su "Preferisco non dirlo" → `dismissed_count++`, non ripresenta per 14g (o mai dopo 3 skip).

---

## Costo AI

Zero. Questa feature è **100% deterministica**. Nessun field richiede AI per essere raccolto o utilizzato.

---

## Chiusura — richieste di approvazione

1. **I 5 field proposti sono quelli giusti?** O vuoi aggiungere/togliere?
2. **Il wording IT delle domande suona naturale per te?** Posso aggiustare prima dell'implementazione.
3. **UX della card progressive_knowledge** (chip orizzontali per risposte strutturate) va bene o vuoi uno sheet?
4. **Settings → Casa → "Dimentica…"** come superficie per i 5 toggle di rimozione: OK?
5. **Timeline**: implemento TUTTI e 5 i field in un unico blocco (schema + resolver + UI card + settings toggles) o preferisci un rollout graduale (es. prima has_outdoor_space + most_used_room, poi gli altri)?

**NESSUNA implementazione finché non ricevo risposte su questi 5 punti.**

---

## Guardrail invariati

Zero publish, zero deploy, zero build, zero push reale, zero submission, zero RevenueCat/pricing changes, zero AI model/provider changes, zero SIWA/JWT changes, zero APNs/push credentials changes, zero migration distruttive.
