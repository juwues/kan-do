/**
 * @module stageTheme
 * @description The Nuxt UI defaults an overlay stage on `/ui` hands its overlays through `UTheme` (#1154, D2), keyed as
 * Nuxt UI keys its themes (`dropdownMenu`). UTheme fills only props a component does not pass itself, and `content` is
 * one prop: an entry example that places its menu (`content: { align: 'end' }`) gets these merged under its own
 * (`withStageContent`), so it keeps the stage's quiet focus and outside handling.
 *
 * - Not modal: no focus trap, no scroll lock, no `aria-hidden` on the page, no `pointer-events: none` on <body>
 * - No auto-focus on open or close, no dismissal by an outside interaction: several examples stay open side by side; a
 *   command palette's search field does not focus itself on mount either (#1164: the staged app palette scrolled the
 *   one-page view to its sample)
 * - A drawer without body styles, handle-only drag and no overlay of its own (the stage draws the scrim)
 * - Menus, popovers and tooltips are placed by their anchor alone, start-aligned (`avoidCollisions: false`): the stage is
 *   sized for the menu, and reka's collision handling measures the window, so a stage below the fold showed its menu
 *   shifted out of the stage and cut off
 *
 * Dev tool only: `/ui` is removed from every shipped build.
 */

const prevent = (event: Event) => event.preventDefault()

const QUIET = { onOpenAutoFocus: prevent, onCloseAutoFocus: prevent, onInteractOutside: prevent }
const ANCHORED = { ...QUIET, avoidCollisions: false, align: 'start' }
/** A context menu opens at a point (no `align`); the stage pins it there. */
const AT_POINT = { ...QUIET, avoidCollisions: false }

export const STAGE_THEME: Record<string, Record<string, unknown> & { content?: Record<string, unknown> }> = {
  modal: { modal: false, content: QUIET },
  slideover: { modal: false, content: QUIET },
  drawer: { modal: false, noBodyStyles: true, handleOnly: true, overlay: false, content: QUIET },
  popover: { modal: false, content: ANCHORED },
  dropdownMenu: { modal: false, content: ANCHORED },
  contextMenu: { modal: false, content: AT_POINT },
  tooltip: { content: { avoidCollisions: false, align: 'start' } },
  commandPalette: { autofocus: false },
}

/** An example's own `content` over the stage's for its theme (`dropdown-menu`); `undefined` when the example passes none. */
export function withStageContent(theme: string | undefined, content: unknown): Record<string, unknown> | undefined {
  if (!content || typeof content !== 'object') return undefined
  const key = (theme ?? '').replace(/-(\w)/g, (_, c: string) => c.toUpperCase())
  return { ...STAGE_THEME[key]?.content, ...(content as Record<string, unknown>) }
}
