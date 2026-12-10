/** One chip of the timebox offer in the task sheet's Zeiterfassung (#1130) */
export interface TimeboxOffer {
  minutes: number
  /** The suggestion from similar tasks (`useTimeboxSuggestion`), shown as "Vorschlag {n} min" */
  suggested: boolean
}

/**
 * The one-click timeboxes of the offer (#1130, D3): the shared presets, and a suggestion first, in place of the preset
 * nearest to it (the first of two equally near ones), so the row keeps its length and fits one line. No suggestion
 * (0, negative, not a number) leaves the presets as they are.
 */
export function timeboxOffers(presets: readonly number[], suggestion: number): TimeboxOffer[] {
  const plain = presets.map(minutes => ({ minutes, suggested: false }))
  if (!Number.isFinite(suggestion) || suggestion <= 0 || presets.length === 0) return plain
  let nearest = 0
  presets.forEach((minutes, index) => {
    if (Math.abs(minutes - suggestion) < Math.abs(presets[nearest]! - suggestion)) nearest = index
  })
  return [{ minutes: Math.round(suggestion), suggested: true }, ...plain.filter((_, index) => index !== nearest)]
}
