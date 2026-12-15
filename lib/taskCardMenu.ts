/**
 * @module lib/taskCardMenu
 * @description The hand-over between `TaskCardContextMenu` and the `TaskCard` inside it (#1267): the menu provides a
 * function that opens its reduced tap menu at a point, and the card calls it instead of opening the sheet when a touch
 * or pen tap lands on it at phone width or on a device without hover (`tapOpensCardMenu`). A card without a menu around
 * it (a trash entry, the add-sheet draft, a static-mode card, the drag preview) injects nothing and keeps opening the sheet.
 */
import type { InjectionKey, Ref } from 'vue'
import { BREAKPOINT_QUERIES } from '~/lib/breakpoints'

export interface TaskCardMenuPoint { x: number, y: number }

export type OpenTaskCardMenu = (point: TaskCardMenuPoint) => void

export const TASK_CARD_MENU_KEY: InjectionKey<OpenTaskCardMenu | null> = Symbol('task-card-menu')

/** Whether the card's menu is open: the card keeps its pressed tone meanwhile, so the menu reads as its own */
export const TASK_CARD_MENU_OPEN_KEY: InjectionKey<Readonly<Ref<boolean>>> = Symbol('task-card-menu-open')

/** Where the ⋯ corner button of #296 showed: phone width or a device without hover (no right-click there) */
export const TAP_MENU_MEDIA = `${BREAKPOINT_QUERIES.phone}, (hover: none)`

/**
 * Whether a click on a card is a tap that opens the card menu (#1267): a real press (`detail` > 0; Enter on the card
 * dispatches a click with detail 0) by touch or pen, on phone width or a device without hover. A mouse keeps the sheet.
 */
export function tapOpensCardMenu(pointerType: string, detail: number, matches: (query: string) => boolean): boolean {
  return detail > 0 && (pointerType === 'touch' || pointerType === 'pen') && matches(TAP_MENU_MEDIA)
}
