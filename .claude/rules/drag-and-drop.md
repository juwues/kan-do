---
paths:
  - "composables/useBoardDndKit.ts"
  - "composables/useColumnSortable.ts"
  - "composables/useStack*.ts"
  - "composables/useTaskSwap.ts"
  - "composables/useBoardFocus.ts"
  - "components/board/**"
  - "utils/planDrop.ts"
  - "components/task/TaskStack*.vue"
  - "assets/css/dnd.css"
  - "assets/css/board.css"
  - "tests/e2e/{drag-*,dnd-*,stack-*,done-drop,grouped-dnd,sorting,jetzt-*,board-focus}.spec.ts"
  - "tests/e2e/helpers/dnd.ts"
  - "tests/components/board/**"
  - "docs/testing/e2e-dnd-patterns.md"
---
# Drag-and-drop rules (board, cards, stacks; `@dnd-kit/vue`)

`composables/useBoardDndKit.ts` orchestrates; its module header and the doc comments of `useColumnSortable`, `useDropMotion`, `restoreDraggedElement`, `resolvePlanDrop`, `canSwapIntoProgress` and `moveOrSwapToStatus` explain the mechanisms. `tests/config/rule-contracts.test.ts` holds: registration only through `useColumnSortable`, no `setDragImage`, no store write in `onDragOver`, no `:has()` rooted at the board or `<html>` or on a card (#1135: WebKit restyles every card at each sort step), no `<template v-for>` around board items. What no test holds:

- **Moves are written on drop:** `onDragEnd` persists (`onDragStart` only ends the timebox nudge); the context menu, palette and sheet move or swap through `useTaskOperations.moveOrSwapToStatus`, never a copy of the WIP or swap condition.
- **Transitions:** `DragOverlay` is viewport-fixed outside `.board-container`; any transition on `.board` during a drag desyncs it from the placeholder (`.board.dragging { transition: none }`, `board.css`). A new rule under `.board.dragging` keys on a class or attribute of its subject, never `*` under a toggled ancestor; measure with `npm run perf:audit -- --only drag` (#285).
- **The origin column (#372):** judge "back over the origin" by `source.initialGroup`, never `source.group` (it follows the card into every column it was sorted into). A column whose only card is the dragged one is empty by its list's DOM, not the store.
- **Stacks (#147, #150, ADR 004 d5):** a collapsed stack is one sortable (id = its front task); never move stack nodes by hand.
- **One root node per list item (#146):** `BoardColumnItem` renders one element per item; Vue removes a fragment by its anchors and sweeps the dragged node away with it.
- **Drop motion (kd#181):** never bind overlay content to `draggedTaskId` alone (cleared at release; use `landingTaskId`), never trigger the set-down by watching classes.
- **Place "Alle" (#355, #797):** a function input to `useSortable` / `useDroppable` (`accept`, `plugins`) goes in as a getter (the Vue binding calls a bare function as a value getter). Entity `data` flags of a card and of the side must differ (a sortable is its own drop target after every sort). A task is one sortable at any time: never render a card in both places. A selector that means Offen's own cards on "Alle" excludes `[data-today-extra]`. Spec: `tests/e2e/all-place.spec.ts`.
- **E2E:** during a cross-column drag `.kando-dnd-dragged` physically moves to the destination list: assert it there, not in the source. Measure a card's box only after `dropSettled(page)` (the set-down scales it for 200 ms). Touch hold vs drag (#296): reka's `ContextMenuTrigger` opens a held touch itself after 700 ms; test it with a hold E2E.

Mobile swipe and edge-scroll: `.claude/rules/mobile-board.md`. E2E drag simulation: `.claude/rules/e2e.md`.
