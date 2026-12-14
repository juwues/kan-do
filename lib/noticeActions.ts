import type { ButtonProps } from '@nuxt/ui'

/**
 * The look of a notice's buttons (#1230, #1234): the main action is neutral soft, every further one neutral ghost (DESIGN.md
 * "Trigger an action": soft for the main action of a row, ghost for the rest). No notice uses a link button. This file is the
 * one place that names the pair: a notice whose buttons Nuxt UI renders (the `actions` of a `UAlert`) goes through
 * `noticeActions`, a notice that places its own `UButton`s (the intro notes) binds the two sets with `v-bind`.
 */
export const NOTICE_MAIN = { color: 'neutral', variant: 'soft' } as const satisfies ButtonProps
export const NOTICE_QUIET = { color: 'neutral', variant: 'ghost' } as const satisfies ButtonProps

/**
 * The action pair of a notice (`UAlert` `variant="flat"` with `actions`, #1230): the first action is the main one (soft), every
 * further action is ghost. The alert renders its actions as `UButton`s from these props at its own `xs` size (the standard
 * 36 px line in this theme), so the theme cannot set their look: this is where it is set. A call site passes label, handler and test id only.
 */
export function noticeActions(main: ButtonProps, ...more: ButtonProps[]): ButtonProps[] {
  return [
    { ...main, ...NOTICE_MAIN },
    ...more.map((action): ButtonProps => ({ ...action, ...NOTICE_QUIET })),
  ]
}
