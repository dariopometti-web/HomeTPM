/**
 * storage-keys.ts — centralized AsyncStorage key constants (Jun 2026).
 *
 * Grouping all key strings in one module avoids drift between the writer
 * and the reader (a classic class of bug when two screens disagree on
 * the exact key). Every key is namespaced under `homeflow.` for easy
 * discovery during a storage dump.
 *
 * Add new keys here. Do NOT inline string literals across screens.
 */

/** Written by the main onboarding flow after a FULL completion (not a
 * skip). Consumed by the Home screen on the first mount after that
 * completion to auto-open the Home Intelligence first-reveal cinematic.
 * Deleted after the reveal is consumed (via CTA or dismiss) so it never
 * replays. */
export const HI_FIRST_REVEAL_PENDING_KEY = 'homeflow.hi_first_reveal.pending.v1';
