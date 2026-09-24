/**
 * Twin V2 Scene State Machine — Block A (Scene Lifecycle & Loading).
 *
 * PHASES (strictly ordered, forward-only progression):
 *   idle       → nothing mounted, waiting for HomeConfig
 *   loading    → GLBs pre-fetching (LOD2 per Overview, LOD1 per Room)
 *   warming    → GLBs loaded, PMREM baking, first render pass compiling shaders
 *   ready      → scene rendered offscreen, no user-visible flash risk
 *   visible    → scene fade-in complete (250-350ms), loading overlay dismissed
 *   interactive→ camera controls enabled, orbit/tap allowed
 *
 * WHY:
 *   L'app precedente montava GLB e muri simultaneamente, producendo il
 *   flash "griglia → pavimenti → muri → mobili" documentato dalla Charter.
 *   Questa macchina a stati garantisce che la scena appaia SOLO quando è
 *   completamente pronta, con transizione di fade-in curata.
 *
 * TRANSITIONS:
 *   Solo la funzione `transition()` può cambiare stato, e blocca
 *   transizioni all'indietro (idle← visible è invalido). Errori vengono
 *   loggati come warning e restano NO-OP → coerenza garantita.
 */
import React from 'react';
import { ck } from './twin-checkpoints';

export type TwinScenePhase =
  | 'idle'
  | 'loading'
  | 'warming'
  | 'ready'
  | 'visible'
  | 'interactive';

const PHASE_ORDER: Record<TwinScenePhase, number> = {
  idle: 0,
  loading: 1,
  warming: 2,
  ready: 3,
  visible: 4,
  interactive: 5,
};

export interface SceneProgress {
  phase: TwinScenePhase;
  /** 0..1: quota di asset caricati / warming completo (usata per progress bar). */
  progress: number;
  /** Descrizione umana ("Preparo la tua casa…"). */
  message: string;
  /** True se qualche asset ha fallito il preload (fallback fase, ma non blocca). */
  hasFailures: boolean;
  /** Testi diagnostici per debug overlay. */
  detail?: string;
}

const INITIAL: SceneProgress = {
  phase: 'idle',
  progress: 0,
  message: 'Preparo la tua casa…',
  hasFailures: false,
};

type Listener = (state: SceneProgress) => void;

export class TwinSceneStateMachine {
  private state: SceneProgress = { ...INITIAL };
  private listeners = new Set<Listener>();
  private startedAt = 0;

  getState(): SceneProgress {
    return this.state;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    fn(this.state);
    return () => { this.listeners.delete(fn); };
  }

  private emit() {
    for (const fn of this.listeners) {
      try { fn(this.state); } catch { /* ignore */ }
    }
  }

  reset() {
    this.state = { ...INITIAL };
    this.startedAt = 0;
    ck('scene-state:reset');
    this.emit();
  }

  /** Transizione monotona: se target < current, log warning e NO-OP. */
  transition(target: TwinScenePhase, patch?: Partial<SceneProgress>) {
    const curr = this.state.phase;
    if (PHASE_ORDER[target] < PHASE_ORDER[curr]) {
      // eslint-disable-next-line no-console
      console.warn(`[TwinSceneState] Ignored backward transition ${curr} → ${target}`);
      return;
    }
    if (target === curr && !patch) return;
    if (curr === 'idle' && target !== 'idle') this.startedAt = Date.now();
    const next: SceneProgress = {
      ...this.state,
      ...(patch || {}),
      phase: target,
    };
    // Default messaging per phase (unless overridden by patch)
    if (!patch?.message) {
      switch (target) {
        case 'loading': next.message = 'Carico gli ambienti…'; break;
        case 'warming': next.message = 'Rifinisco luci e materiali…'; break;
        case 'ready': next.message = 'Ultimi ritocchi…'; break;
        case 'visible': next.message = ''; break;
        case 'interactive': next.message = ''; break;
      }
    }
    this.state = next;
    ck(`scene-state:${target}`, {
      progress: +next.progress.toFixed(2),
      failures: next.hasFailures,
      elapsedMs: this.startedAt ? Date.now() - this.startedAt : 0,
    });
    this.emit();
  }

  updateProgress(progress: number, detail?: string) {
    if (this.state.phase !== 'loading' && this.state.phase !== 'warming') return;
    const clamped = Math.max(0, Math.min(1, progress));
    if (Math.abs(clamped - this.state.progress) < 0.01 && !detail) return;
    this.state = { ...this.state, progress: clamped, detail };
    this.emit();
  }

  markFailure(detail?: string) {
    this.state = { ...this.state, hasFailures: true, detail };
    ck('scene-state:failure', { detail });
    this.emit();
  }
}

/** React hook: subscribe to a machine instance. */
export function useSceneState(machine: TwinSceneStateMachine): SceneProgress {
  const [state, setState] = React.useState<SceneProgress>(() => machine.getState());
  React.useEffect(() => machine.subscribe(setState), [machine]);
  return state;
}
