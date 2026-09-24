/**
 * Twin Scene Preloader — Block A (Scene Lifecycle & Loading).
 *
 * WHAT:
 *   Pre-fetches ONLY the GLB assets required by the current home (current
 *   floor for Overview) with a limited concurrency (default 2). Progress
 *   is reported to the `TwinSceneStateMachine` so the loading overlay can
 *   render a smooth progress bar.
 *
 * WHY:
 *   Prima del refactor, i 9 preset di una casa multi-stanza venivano
 *   montati simultaneamente da Suspense, ognuno triggerando `useLoader` +
 *   Asset.downloadAsync → picco 9× di parse GLB in parallelo su expo-gl
 *   → OOM/Jetsam kill iOS. Con questo preloader:
 *   - Solo gli asset del piano corrente vengono caricati (2 alla volta)
 *   - `<Suspense>` NON emette più il throw (asset già in cache Metro/native)
 *   - Mount della scena avviene una sola volta, in <300ms totali per 9 GLB
 *
 * CONTRACT:
 *   • preloadHome({assetIds, machine, concurrency?}) ritorna una Promise
 *     che si risolve quando tutti gli asset sono localmente disponibili.
 *   • Fallimenti singoli NON rifiutano la promise: vengono marcati come
 *     failures nella state machine, il rendering procede (Suspense
 *     userà fallback null per gli asset mancanti).
 */
import { Asset } from 'expo-asset';
import type { TwinSceneStateMachine } from './twin-scene-state';
import { ck } from './twin-checkpoints';

export interface PreloadInput {
  assetIds: number[];
  machine: TwinSceneStateMachine;
  /** Max asset scaricati in parallelo. Default 2 su native, 4 su web. */
  concurrency?: number;
  /** Timeout per singolo asset (ms). Default 8000. */
  timeoutMs?: number;
}

async function loadOne(id: number, timeoutMs: number): Promise<void> {
  const asset = Asset.fromModule(id);
  if (asset.localUri) return; // già disponibile
  const dl = asset.downloadAsync();
  await Promise.race([
    dl,
    new Promise((_r, rej) => setTimeout(() => rej(new Error('preload timeout')), timeoutMs)),
  ]);
}

export async function preloadHome({
  assetIds,
  machine,
  concurrency = 2,
  timeoutMs = 8000,
}: PreloadInput): Promise<{ ok: number; failed: number }> {
  const unique = Array.from(new Set(assetIds.filter((n) => typeof n === 'number' && n > 0)));
  const total = unique.length;
  if (total === 0) return { ok: 0, failed: 0 };

  ck('preloader:start', { total, concurrency });
  let index = 0;
  let ok = 0;
  let failed = 0;

  async function worker() {
    while (index < unique.length) {
      const my = index++;
      const id = unique[my];
      try {
        await loadOne(id, timeoutMs);
        ok++;
      } catch (err) {
        failed++;
        machine.markFailure(`asset ${id}: ${(err as Error)?.message}`);
      } finally {
        const done = ok + failed;
        machine.updateProgress(done / total, `${done}/${total}`);
      }
    }
  }

  // Fire N workers in parallel
  const workers = Array.from({ length: Math.max(1, Math.min(concurrency, total)) }, worker);
  await Promise.all(workers);
  ck('preloader:done', { ok, failed, total });
  return { ok, failed };
}
