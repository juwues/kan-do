import type { ButtonProps } from '@nuxt/ui'

/**
 * The action pair of a notice (`UAlert` `variant="flat"` with `actions`, #1230): the first action is the main one, neutral
 * soft; every further action is neutral ghost (DESIGN.md "Trigger an action": soft for the main action of a row, ghost for
 * the rest). The alert renders its actions as `UButton`s from these props at its own `xs` size, so the theme cannot set
 * their look: this is the one place it is set. A call site passes label, handler and test id only.
 */
export function noticeActions(main: ButtonProps, ...more: ButtonProps[]): ButtonProps[] {
  return [
    { ...main, color: 'neutral', variant: 'soft' },
    ...more.map((action): ButtonProps => ({ ...action, color: 'neutral', variant: 'ghost' })),
  ]
}
