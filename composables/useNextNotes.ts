/**
 * @composable useNextNotes
 * @description "Neu in diesem Build" in Kan-do Next (#1037), aligned with "What's new" (`useWhatsNew`): on the first
 * start of a build with PRs the app has not shown, a quiet toast names the build and the count; its button opens
 * `NextNotesDialog` (new PRs first, then the rest of the build). The palette row of the Kan-do Next tools opens the dialog
 * any time and changes no seen state. State is module-level so the toast, the palette and the dialog share it.
 * @responsibility
 * - The split into new and earlier PRs is taken once per start (`checkOnStart`) and kept for the re-open, so the PRs this
 *   start announced stay "new" for the rest of it
 * - Seen state (`lib/kandoNextNotes.ts`) is written when the toast shows, so a missed or dismissed toast never comes back;
 *   unreadable storage shows nothing and writes nothing
 */
import { hasInjectionContext, reactive } from 'vue'
import { translate } from '~/lib/i18n'
import { readSeenPrs, splitNotes, writeSeenPrs, type BuildNote, type NextBuildInfo } from '~/lib/kandoNextNotes'
import { useNuxtApp, useToast } from '#imports'

export const NEXT_NOTES_TOAST_ID = 'kando-next-notes'
const GATE_POLL_MS = 400

interface NextNotesState {
  open: boolean
  info: NextBuildInfo | null
  fresh: BuildNote[]
  earlier: BuildNote[]
  /** The start-up check ran: once per start */
  checked: boolean
}

const state = reactive<NextNotesState>({ open: false, info: null, fresh: [], earlier: [], checked: false })

/** Test seam: a fresh start. */
export function resetNextNotesState(): void {
  Object.assign(state, { open: false, info: null, fresh: [], earlier: [], checked: false })
}

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

/** @param buildInfo the build's info (`__KANDO_NEXT_BUILD__`; null in a build made without it) */
export function useNextNotes(buildInfo: NextBuildInfo | null) {
  const toast = () => (hasInjectionContext() ? useToast() : useNuxtApp().vueApp.runWithContext(() => useToast()))

  /** Start-up: the toast when the build has PRs not shown yet; never while `isOnboarding`. */
  async function checkOnStart(isOnboarding: () => boolean = () => false): Promise<void> {
    if (state.checked || !buildInfo) return
    state.checked = true
    const store = storage()
    if (!store) return
    let seen: Set<number> | null
    try {
      store.getItem('')
      seen = readSeenPrs(store)
    } catch {
      return
    }
    const { fresh, earlier } = splitNotes(buildInfo, seen)
    Object.assign(state, { info: buildInfo, fresh, earlier })
    if (fresh.length === 0) return

    // A toast is not modal: only onboarding makes it wait
    await new Promise<void>((resolve) => {
      const tryShow = () => {
        if (isOnboarding()) return
        clearInterval(timer)
        resolve()
      }
      const timer = setInterval(tryShow, GATE_POLL_MS)
      tryShow()
    })
    writeSeenPrs(store, buildInfo)
    toast().add({
      id: NEXT_NOTES_TOAST_ID,
      title: translate('kandoNext.notes.toast', { build: buildInfo.build, count: fresh.length }, fresh.length),
      icon: 'i-lucide-sparkle',
      color: 'neutral',
      duration: 10000,
      actions: [{ label: translate('kandoNext.notes.title'), color: 'neutral', variant: 'soft', onClick: () => { state.open = true } }],
    })
  }

  /** The palette row: the dialog with this start's split (or, when the check took none, the stored one; unreadable storage lists every PR as new). */
  function openNotes(): void {
    if (buildInfo && state.info === null) {
      let seen: Set<number> | null
      try {
        const store = storage()
        seen = store ? readSeenPrs(store) : null
      } catch {
        seen = null
      }
      Object.assign(state, { info: buildInfo, ...splitNotes(buildInfo, seen) })
    }
    state.info = buildInfo
    state.open = true
  }

  function close(): void {
    state.open = false
  }

  return { state, checkOnStart, openNotes, close }
}
