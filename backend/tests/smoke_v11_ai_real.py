"""HomeTPM 1.1 · Nov 2026 · 2 real AI smoke calls (approved minimum).

Purpose: prove the routing gpt-5.4-mini / gpt-4o-mini via the actual
HomeTPM code path (ai_provider._call_proxy → Emergent proxy).

No code modifications. Uses smallest possible prompts to keep the
Universal Key spend near zero. Also inserts a real ai_usage_events row
per call so the pipeline is exercised end-to-end.
"""
from __future__ import annotations
import asyncio, sys, uuid, time
sys.path.insert(0, "/app/backend")
from dotenv import load_dotenv
load_dotenv("/app/backend/.env")

import ai_provider as aip
import ai_quota as _aiq
from server import _raw_db as raw_db


async def run_flow(flow: str, expected_model: str):
    print(f"\n=== {flow.upper()} (expected model: {expected_model}) ===")
    # Directly call _call_proxy so we can also observe the returned body["model"].
    model = aip.model_for(flow)
    assert model == expected_model, f"env misconfigured: {flow} → {model}"

    # Minimum-token prompt.
    if flow == "chat":
        messages = [
            {"role": "system", "content": "Reply with exactly 'ok'."},
            {"role": "user", "content": "hi"},
        ]
        max_tokens = 5
    else:  # tips
        messages = [
            {"role": "system", "content": "Reply with just: {\"o\":1}"},
            {"role": "user", "content": "go"},
        ]
        max_tokens = 10

    t0 = time.time()
    status_code = 0
    err = None
    body = {}
    hdr = {}
    dt = 0
    try:
        body, hdr, dt = await aip._call_proxy(
            model=model, messages=messages,
            max_tokens=max_tokens, timeout_s=20.0, temperature=0.0,
        )
        status_code = 200
    except aip.AIProviderError as e:
        err = f"AIProviderError: {e}"
        status_code = -1
    except aip.AITimeoutError as e:
        err = f"AITimeoutError: {e}"
        status_code = -2
    except aip.AIBudgetExhaustedError as e:
        err = f"AIBudgetExhaustedError: {e}"
        status_code = 402
    except aip.AIRateLimitedError as e:
        err = f"AIRateLimitedError: {e}"
        status_code = 429
    except Exception as e:
        err = f"Other: {type(e).__name__}: {e}"
        status_code = -99
    elapsed = int((time.time() - t0) * 1000)

    if status_code != 200:
        print(f"  ERROR: {err}")
        print(f"  latency_ms: {elapsed}")
        return None

    # Extract observed values
    observed_model = body.get("model")
    provider_field = "openai" if model.startswith(("gpt-", "o1", "o3", "o4")) else "anthropic"
    usage = body.get("usage") or {}
    in_tok = int(usage.get("prompt_tokens") or 0)
    out_tok = int(usage.get("completion_tokens") or 0)
    tot_tok = int(usage.get("total_tokens") or 0)
    try:
        cost = float(hdr.get("x-litellm-response-cost", 0) or 0)
    except Exception:
        cost = 0.0

    print(f"  flow                : {flow}")
    print(f"  requested model     : {model}")
    print(f"  observed body.model : {observed_model}")
    print(f"  HTTP status         : {status_code}")
    print(f"  input tokens        : {in_tok}")
    print(f"  output tokens       : {out_tok}")
    print(f"  total tokens        : {tot_tok}")
    print(f"  effective cost USD  : {cost:.6f}")
    print(f"  latency_ms          : {dt}")

    # Insert into ai_usage_events via the real recorder so we can verify.
    fake_account = f"smoketest-{uuid.uuid4()}"
    await _aiq.log_event(
        raw_db, account_id=fake_account, tier="free", flow=flow,
        model=observed_model or model, provider=provider_field,
        input_tokens=in_tok, output_tokens=out_tok, total_tokens=tot_tok,
        cost_usd=cost, latency_ms=dt, status="ok",
    )
    # Read back
    ev = await raw_db.ai_usage_events.find_one({"account_id": fake_account})
    print(f"  ai_usage_events row : id={ev.get('id')} model={ev.get('model')} flow={ev.get('flow')} cost={ev.get('cost_usd')}")
    # cleanup
    await raw_db.ai_usage_events.delete_many({"account_id": fake_account})
    await raw_db.ai_usage_period.delete_many({"account_id": fake_account})
    return {
        "flow": flow, "requested_model": model, "observed_model": observed_model,
        "status": status_code, "in": in_tok, "out": out_tok, "cost": cost, "dt": dt,
    }


async def main():
    r1 = await run_flow("chat", "gpt-5.4-mini")
    r2 = await run_flow("tips", "gpt-4o-mini")

    print("\n\n=== SUMMARY ===")
    for r in (r1, r2):
        if r:
            print(f"  {r['flow']:6s} | req={r['requested_model']:14s} → obs={r['observed_model']:20s} | HTTP {r['status']} | in={r['in']:3d} out={r['out']:3d} | ${r['cost']:.6f} | {r['dt']}ms")
        else:
            print(f"  (flow FAILED)")


if __name__ == "__main__":
    asyncio.run(main())
