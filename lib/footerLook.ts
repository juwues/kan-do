/**
 * @module footerLook
 * @description The temporary footer-look switch of Kan-do Next (#1055): which of the three card-footer looks the board
 * wears. `grey` (B, default since test round 4), `plain` (C) or `today` (the look before #1055). The look is the `data-footer-look`
 * attribute on <html>; the two restyles are CSS blocks keyed on it (`assets/css/footer-look.css`), so deleting the loser
 * in hardening is one block. Callers gate on `__KANDO_NEXT__`, so every other build drops this module with the switch.
 * @responsibility
 * - Parse, cycle and persist the look (`localStorage`, outside the persisted stores, like `kando-next-seen-prs`)
 * - Hold the current look as shared state for the pill, the shortcut and the palette row
 */
import { ref } from 'vue'

export const FOOTER_LOOKS = ['plain', 'grey', 'today'] as const
export type FooterLook = typeof FOOTER_LOOKS[number]

/** `-4`: test round 4 made B the default, so a look stored by an earlier round (C, mostly) does not hide it */
export const FOOTER_LOOK_KEY = 'kando-next-footer-look-4'
export const DEFAULT_FOOTER_LOOK: FooterLook = 'grey'

/** Dev-only copy (no i18n, #1055): the pill and the palette row. */
export const FOOTER_LOOK_LABELS: Record<FooterLook, string> = { plain: 'C: Plain text', grey: 'B: Grey tone', today: 'A: Today' }

/** A stored value as a look; anything unknown falls back to the default. */
export function parseFooterLook(raw: unknown): FooterLook {
  return FOOTER_LOOKS.find(look => look === raw) ?? DEFAULT_FOOTER_LOOK
}

/** The look after (`step` 1) or before (`step` -1) `current`, wrapping around. */
export function stepFooterLook(current: FooterLook, step: 1 | -1 = 1): FooterLook {
  const index = FOOTER_LOOKS.indexOf(current)
  return FOOTER_LOOKS[(index + step + FOOTER_LOOKS.length) % FOOTER_LOOKS.length]!
}

export const footerLook = ref<FooterLook>(DEFAULT_FOOTER_LOOK)

const storage = (): Storage | null => (typeof localStorage === 'undefined' ? null : localStorage)

function apply(look: FooterLook): void {
  if (typeof document !== 'undefined') document.documentElement.dataset.footerLook = look
}

/** Reads the stored look and puts it on <html>; call once at start. */
export function initFooterLook(): FooterLook {
  let stored: string | null = null
  try { stored = storage()?.getItem(FOOTER_LOOK_KEY) ?? null } catch { /* storage blocked: the default */ }
  footerLook.value = parseFooterLook(stored)
  apply(footerLook.value)
  return footerLook.value
}

/** Switches the look at once (no reload) and keeps it for the next start. */
export function setFooterLook(look: FooterLook): void {
  footerLook.value = look
  apply(look)
  try { storage()?.setItem(FOOTER_LOOK_KEY, look) } catch { /* storage full or blocked: this session only */ }
}

export const cycleFooterLook = (step: 1 | -1 = 1): void => setFooterLook(stepFooterLook(footerLook.value, step))
