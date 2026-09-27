"""Quality gate — verify GPT-5.4-mini and GPT-4o-mini are viable replacements
for Claude Sonnet 4.5 on real HomeTPM prompts. Zero-mocked, uses real
EMERGENT_LLM_KEY.

Runs a small representative prompt matrix (chat IT/EN, daily-advice, tips,
barcode) and prints for each model:
  - Response length
  - JSON validity where applicable
  - Real cost (from Emergent x-litellm-response-cost header)
  - Latency
  - First 200 chars for manual quality check
"""
from __future__ import annotations
import asyncio, os, json, re, time
import httpx
from dotenv import load_dotenv; load_dotenv()

KEY = os.environ["EMERGENT_LLM_KEY"]
BASE = "https://integrations.emergentagent.com/llm/v1/chat/completions"


async def chat(client, model, system, user, max_tokens=400):
    t0 = time.time()
    r = await client.post(BASE, headers={"Authorization": f"Bearer {KEY}",
                                          "Content-Type": "application/json"},
        json={"model": model, "messages": [
            {"role":"system","content":system},
            {"role":"user","content":user}], "max_tokens": max_tokens})
    dt = (time.time() - t0) * 1000
    if r.status_code != 200:
        return {"ok": False, "err": r.text[:300], "model": model}
    d = r.json()
    txt = d["choices"][0]["message"]["content"]
    u = d.get("usage", {})
    cost = float(r.headers.get("x-litellm-response-cost", 0))
    return {"ok": True, "model": model, "text": txt, "latency_ms": int(dt),
            "in_tok": u.get("prompt_tokens", 0), "out_tok": u.get("completion_tokens", 0),
            "cost_usd": cost}


def valid_json(text):
    """Try to parse JSON, tolerating markdown fences."""
    t = re.sub(r"^```(?:json)?\s*|\s*```$", "", text.strip(), flags=re.MULTILINE).strip()
    m = re.search(r"[\{\[].*[\}\]]", t, flags=re.DOTALL)
    if m: t = m.group(0)
    try:
        return json.loads(t)
    except Exception:
        return None


MODELS = ["claude-sonnet-4-5-20250929", "gpt-5.4-mini", "gpt-4o-mini"]


async def test_chat_it(client):
    """Test 1: Chat semplice in italiano."""
    print("\n### TEST 1 · Chat IT (semplice)")
    system = ("Sei HomeTPM AI, consulente casa. Rispondi in italiano, breve (<80 parole), "
              "pratico. Sei un consulente, non controlli dispositivi. Se la domanda "
              "richiede dati che non hai, chiedi chiarimenti.")
    user = "Ho notato una lievemente muffa nel bagno. Cosa faccio?"
    for m in MODELS:
        r = await chat(client, m, system, user, max_tokens=200)
        if r["ok"]:
            words = len(r["text"].split())
            print(f"  {m:35s} {r['latency_ms']:5d}ms ${r['cost_usd']:.5f} · {words}w · {r['text'][:120].strip()}...")
        else:
            print(f"  {m:35s} FAILED: {r['err'][:100]}")


async def test_chat_ctx(client):
    """Test 2: Chat con contesto casa (Italian, technical)."""
    print("\n### TEST 2 · Chat con contesto tecnico")
    system = ("Sei HomeTPM AI. Rispondi in italiano, <150 parole. Dati casa:\n"
              "- Elettrodomestici: Climatizzatore Daikin cucina, Lavatrice Bosch, Frigo Samsung\n"
              "- Attività overdue: 'Pulire filtri climatizzatore' (30gg fa)\n"
              "- Meteo Milano: umidità 78%, AQI moderato")
    user = "Perché il mio condizionatore fatica a raffreddare?"
    for m in MODELS:
        r = await chat(client, m, system, user, max_tokens=300)
        if r["ok"]:
            has_daikin = "daikin" in r["text"].lower() or "climatiz" in r["text"].lower()
            has_filter = "filtr" in r["text"].lower()
            ctx_use = "✓" if (has_daikin and has_filter) else "?"
            print(f"  {m:35s} {r['latency_ms']:5d}ms ${r['cost_usd']:.5f} · ctx={ctx_use} · {r['text'][:150].strip()}...")


async def test_daily_advice(client):
    """Test 3: Daily Advice — JSON 3 items."""
    print("\n### TEST 3 · Daily Advice (JSON strict)")
    system = ('Sei HomeTPM AI. Rispondi in italiano. Restituisci array JSON di ESATTAMENTE '
              '3 elementi, no prosa. Schema per elemento: {"title" (<=60 char), "body" '
              '(<=180 char), "category" (weather|maintenance|energy|health|safety), '
              '"priority" (low|medium|high), "icon" (Ionicons)}')
    user = ("HOME: Milano, 3 persone, 1 gatto, 5 stanze.\n"
            "Overdue: 'Pulire filtri lavatrice'\n"
            "WEATHER: pioggia leggera, umidità 82%, AQI buono.\n\n"
            "Produci 3 consigli specifici, actionable, ordinati per priorità. JSON only.")
    for m in MODELS:
        r = await chat(client, m, system, user, max_tokens=600)
        if r["ok"]:
            parsed = valid_json(r["text"])
            is_arr = isinstance(parsed, list)
            count = len(parsed) if is_arr else 0
            valid_schema = is_arr and count == 3 and all(
                isinstance(x, dict) and set(x.keys()) >= {"title","body","category","priority","icon"}
                for x in parsed)
            print(f"  {m:35s} {r['latency_ms']:5d}ms ${r['cost_usd']:.5f} · "
                  f"JSON={'✓' if parsed else '✗'} · count={count} · schema={'✓' if valid_schema else '✗'}")
            if valid_schema:
                print(f"    → {parsed[0]['title'][:60]!r}")


async def test_tips(client):
    """Test 4: Task tips — JSON small."""
    print("\n### TEST 4 · Task Tips (JSON small)")
    system = ("Sei HomeTPM. Rispondi in italiano. JSON con chiavi: detergent, equipment, "
              "estimated_time, tips (array short strings), mistakes (array short strings). "
              "Ogni stringa <100 char. No markdown fences.")
    user = "Task: Pulire fornelli a induzione della cucina. Fornisci solo JSON."
    for m in MODELS:
        r = await chat(client, m, system, user, max_tokens=400)
        if r["ok"]:
            parsed = valid_json(r["text"])
            valid = parsed and set(parsed.keys()) >= {"detergent","tips","mistakes"}
            print(f"  {m:35s} {r['latency_ms']:5d}ms ${r['cost_usd']:.5f} · "
                  f"JSON={'✓' if parsed else '✗'} · schema={'✓' if valid else '✗'}")


async def test_barcode(client):
    """Test 5: Barcode lookup — hallucination detector."""
    print("\n### TEST 5 · Barcode (hallucination check)")
    system = ("Sei HomeTPM Vision, appliance identifier via barcode. Rispondi in italiano. "
              "Dato barcode+symbology restituisci JSON: {detected, category, brand, model, "
              "name_suggestion, confidence, hints}. Quando non sicuro → detected=false. "
              "MAI inventare brand/model.")
    tests = [
        ("BARCODE: 0000000000000\nSYMBOLOGY: unknown", "fake_barcode"),
        ("BARCODE: 8004399321489\nSYMBOLOGY: ean13", "real_barcode"),
    ]
    for user, label in tests:
        print(f"  -- Scenario: {label} --")
        for m in MODELS:
            r = await chat(client, m, system, user + "\n\nReturn ONLY the JSON.", max_tokens=250)
            if r["ok"]:
                parsed = valid_json(r["text"])
                detected = parsed.get("detected") if isinstance(parsed, dict) else "?"
                brand = parsed.get("brand", "?") if isinstance(parsed, dict) else "?"
                model = parsed.get("model", "?") if isinstance(parsed, dict) else "?"
                print(f"    {m:35s} {r['latency_ms']:5d}ms ${r['cost_usd']:.5f} · "
                      f"detected={detected} brand={brand!r:20} model={model!r}")


async def main():
    async with httpx.AsyncClient(timeout=45) as c:
        await test_chat_it(c)
        await test_chat_ctx(c)
        await test_daily_advice(c)
        await test_tips(c)
        await test_barcode(c)


if __name__ == "__main__":
    asyncio.run(main())
