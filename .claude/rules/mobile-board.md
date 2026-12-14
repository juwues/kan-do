---
paths:
  - "components/board/Board.vue"
  - "components/board/BoardNotPlanned.vue"
  - "components/board/BoardNotPlannedItem.vue"
  - "components/board/BoardCapacityDock.vue"
  - "composables/useBoardPlace.ts"
  - "lib/boardPlace.ts"
  - "tests/e2e/all-place.spec.ts"
  - "composables/useBoardSwipe.ts"
  - "tests/e2e/mobile-*.spec.ts"
  - "assets/css/app-nav.css"
  - "tests/e2e/stack-mobile.spec.ts"
  - "tests/composables/useBoardSwipe.test.ts"
---
# Mobile board rules (≤767px: swipe between pages, edge-scroll during drag)

Mechanisms at the code: `useBoardSwipe` (axis lock, commit thresholds; it stands down while a card is dragged), `lib/boardPlace.ts` (module header: the two places as paths of one page), `useBoardPlace`, `openColumnTitleKey`; the edge-scroll constants `EDGE_HOLD_MS` / `EDGE_ZONE_PX` in `Board.vue`; ADR 017 (no tabs, no dock). `tests/config/rule-contracts.test.ts` holds: the swipe never calls `preventDefault` (dnd-kit needs the touch), and a sheet or the add flow opens under `basePath` / `boardBasePath()`, never a hard-coded `/tasks/…`, so it closes back to the place it was opened on.

- **Vertical scroll stays native:** `touch-action: pan-y` on `.board-container` **and** on each column page (touch-action ends at the nearest scroll container).
- **Pages:** `.board` carries `data-mobile-page` (the index within the place) and `data-place`; `focusin` on a control of an off-screen page makes that page active (the keyboard and screen-reader path). A swipe, the edge-scroll and `focusin` never leave the place; only the app bar does. The board opens on page 1 while Jetzt holds a task.
- **The floating app bar:** page padding, the add-task bar, the Erledigt CTA and toasts clear it by `--phone-bar-offset` (`app-nav.css`); the bar is outside `.board-container`, so a touch on it never swipes.
- **Two places:** a link between "Alle" and "Heute" needs vue-router's `force` (`boardPlaceLocation(place)`, `todayLocation()`): alias to original is a redundant navigation otherwise. Route names stay `tasks`, `tasks-id`, `tasks-add` on `/all`.
- **The side out of view** is `inert` and hidden by the unlayered rules at the end of `board.css`: a rule that must beat a column's `flex` / `relative` utility cannot live in the components layer.
