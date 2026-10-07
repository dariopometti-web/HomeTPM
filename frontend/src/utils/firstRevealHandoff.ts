/**
 * First Reveal post-onboarding handoff — SYNCHRONOUS in-memory flag.
 * (Oct 2026 polish v9 — replaces the broken `?firstReveal=1` query param
 * architecture that leaked the hint into every subsequent re-render of
 * the Home route and left the holding backdrop stuck after Skip.)
 *
 * Semantics:
 *   - `markPending()`   : called by onboarding.tsx RIGHT BEFORE
 *                          `router.replace('/(tabs)/home')`. In-memory,
 *                          synchronous — the Home can read it on its
 *                          first render tick without awaiting storage.
 *   - `consumePending()`: called ONCE by home.tsx inside a `useState`
 *                          initializer so the flag is consumed on first
 *                          mount and NEVER returns true again. This is
 *                          the fundamental difference from a URL param:
 *                          a URL param stays until the user navigates
 *                          away, which left the holding backdrop painted
 *                          after Skip and blocked the app.
 *
 * This module intentionally has ZERO storage, ZERO navigation coupling,
 * ZERO React state. It is a plain boolean flag in module scope — scoped
 * to the current JS runtime (i.e. the current app session). It does NOT
 * replace `HI_FIRST_REVEAL_PENDING_KEY` in AsyncStorage, which is still
 * the AUTHORITATIVE cross-restart one-shot source.
 *
 * The holding backdrop (home.tsx) uses this flag as a VISUAL hint only:
 * it paints the dark backdrop on the FIRST render of the Home — before
 * the async AsyncStorage check (`firstRevealArmed`) has had time to
 * resolve — so there is no window during which the Home paints normally
 * between onboarding completion and Presence mount.
 */

let _pending = false;

export function markFirstRevealHandoffPending(): void {
  _pending = true;
}

export function consumeFirstRevealHandoffPending(): boolean {
  const was = _pending;
  _pending = false;
  return was;
}
