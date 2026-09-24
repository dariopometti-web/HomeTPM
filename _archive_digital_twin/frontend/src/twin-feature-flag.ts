/**
 * Digital Home flag — DEPRECATED, kept as a compatibility shim.
 *
 * From HomeTPM 1.0 (production release) the Digital Home V3 is the ONLY
 * Twin architecture and is always ON. This constant is retained so that
 * any residual import in third-party code / older screens keeps compiling
 * without runtime surprises. New code MUST NOT reference this file — the
 * Twin V3 routes (`/twin`, `/twin-overview`, `/twin-room`) are canonical.
 */
export const TWIN_V2_ENABLED = true;
