# HomeTPM Hybrid V3 · Production Asset Ingestion Pipeline

Pipeline deterministica per trasformare **Production Master PNG** approvati artisticamente in bundle asset production-ready per la Digital Home 2.5D.

## Principi non-negoziabili

- **Input master READ-ONLY BY CONTRACT**: la pipeline non tocca il file di input. Zero mutation, zero rename, zero move, zero chmod.
- **Byte-for-byte copy con verifica SHA-256**: `master_original.png` interno è una copia indipendente, non un hard link.
- **Minimum intervention**: se l'alpha nativo del master è production-grade, salta ogni processing (`alphaProcessingApplied: false`).
- **Lazy loading**: modelli di segmentation caricati SOLO se almeno un asset del batch li richiede.
- **Geometry = PROPOSAL**: OpenCV propone corners/anchor, il visual PASS resta umano nei Golden Set.
- **Zero LLM inference nel loop**: nessun consumo Emergent credits post-setup.
- **FAIL_LOUDLY**: nessun fallback silenzioso.

## Status model esplicito

```
INPUT_VALID
  ↓
ALPHA_NATIVE_PASS  ←→  ALPHA_PROCESSING_REQUIRED
                              ↓
                       ALPHA_TECHNICAL_PASS
  ↓                          ↓
GEOMETRY_PROPOSED  ←────────┘
  ↓
GEOMETRY_VISUAL_PASS (Golden: human, Post-Golden: contract-checked)
  ↓
ENCODING_PASS
  ↓
TECHNICAL_PASS
  ↓
VISUAL_PASS   (Golden: human on QA boards. Post-Golden: batch report scroll)
  ↓
PRODUCTION_READY
```

Nessun asset può saltare `TECHNICAL_PASS → PRODUCTION_READY` senza `VISUAL_PASS`.

## Comandi

```bash
# Dry-run (nessun asset reale, valida installazione + logica)
python pipeline.py synthetic-test

# Single asset (Golden Set mode - richiede visual PASS umano)
python pipeline.py ingest --input /app/pipeline/input/living_premium.png --variant-id living_premium --mode golden

# Batch (post-Golden - usa frozen-contract.json per consistency check)
python pipeline.py ingest-batch --input-dir /app/pipeline/input/ --mode post-golden
```

## Struttura filesystem

- `/app/pipeline/input/` — Production Masters consegnati (immutable)
- `/app/pipeline/work/{variantId}/` — working intermediates (gitignored)
- `/app/frontend/assets/2d/rooms/{variantId}/` — output bundle finale
- `/app/pipeline/frozen-contract.json` — valori camera/scale/palette congelati dopo Golden Set

## Dipendenze

Bootstrap richiede network per primo install. Post-bootstrap: fully local.

```
Pillow, numpy, opencv-python-headless   → sempre necessari
pymatting, scikit-image                  → lazy load quando ALPHA_PROCESSING_REQUIRED
transformers, torch, rembg              → lazy load stesso caso
```
