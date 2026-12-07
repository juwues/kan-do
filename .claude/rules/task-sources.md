---
paths:
  - "composables/useTaskSync.ts"
  - "composables/useTaskMove*.ts"
  - "composables/useAddTarget.ts"
  - "composables/useSourceConnections.ts"
  - "composables/useSavePending.ts"
  - "composables/useUndoWindow.ts"
  - "composables/useTaskDeletion.ts"
  - "composables/useTrash.ts"
  - "store/trash.ts"
  - "lib/trash.ts"
  - "composables/useTaskSources.ts"
  - "integrations/**"
  - "store/remindersConfig.ts"
  - "lib/remindersSource.ts"
  - "lib/taskSources.ts"
  - "lib/taskMoveEvents.ts"
  - "store/tasks.ts"
  - "store/board.ts"
  - "pages/tasks/add.vue"
  - "pages/tasks.vue"
  - "components/task/TaskCard.vue"
  - "components/task/AddTargetSwitch.vue"
  - "components/task/TaskSourceIcon.vue"
  - "utils/sourceFields.ts"
  - "utils/groupingOptions.ts"
  - "utils/dataFile/migrations.ts"
  - "tests/e2e/{mixed-board*,task-move-source,add-task-source,pending-sync,source-*,sources-settings}.spec.ts"
---
# Task source rules (ADR 015)

How each mechanism works is in the doc comment of the code named here and in ADR 015 and its addenda; read those before changing it. This file lists only the contracts that span files. `tests/config/task-source-contracts.test.ts` enforces four more: Notion pages are created only through `NotionSource.create`, the only writers of `sourceNotPlanned`, the one `mergeTasks` caller with `fetchStartedAt` and `pushing`, and that `boardConfig` is written only in the board store.

- **Identity:** every `Task` has `source` and `externalId`; `id` never changes and keys statistics, order, carry-over, archive, timers and routes. Integrations get `externalIdOf(task)`, never `id`. Route by `task.source`, never by the default source, and ask a capability through `sourceCan(source, …)` (`lib/taskSources.ts`), never by the source's name: a new place that creates, deletes, moves or edits a task's text asks `sourceCan` first (Reminders is read-only).
- **Sources config:** read `boardConfig.sources` through `boardStore.defaultSource` / `isIntegrationConnected`; connect and disconnect through `useSourceConnections` (fetch, flush, credentials). Old data goes through the normalisers in `lib/taskSources.ts`.
- **Every write goes through `useTaskSync`:** create through `createTask(draft, source)`, planning through `planTask(s)` / `unplanTask(s)`, a column change of a not-planned task through the status path (`markerSurvives`), a snapshot into another column through `inStatus()`. Never push a moved task while `isMoveHeld` or its create is outstanding (`runSync` routes it).
- **A new push loop** over a source's tasks checks `isRateLimited(source)` and leaves every task it does not send with its marker (#529).
- **A new path that puts a change aside** without a request calls `informUnreachable`; never toast an unreachable source per action (#851).
- **A new create or restore of a page** wraps it in `beginSourceWrite`, notes its doubt on the owner before the request (`tasksStore.beginCreate`, `trash.beginRestoreCreate`, #1091: a restart then looks the page up) and sends only the doubt held before (`withPriorDoubt`), takes it back on an answer that says nothing was made, calls `tasksStore.dropLandedDuplicates` before it adds or completes the task, and after a lost answer offers the cards a fetch made meanwhile (`adoptStrayCardsSince`, #1086; the restore too: a trash entry that takes a page drops its rows' ids, `withoutRowPages`, #1092); a new removal asks `removalVerdict` before `adapter.remove` (#528, #555, #578; mechanism: `useTaskSync`, `lib/createLookup.ts`).
- **Reminders dates** are written only by `writePlanning` on the user's plan (#553).
- **Sub tasks** (#940): a task's checklist is `Task.subtasks`; whether a source has one is `sourceCan(source, 'subtasks')`. Every change goes through `useTaskSync.editSubtasks` (never an `editTask` with `subtasks`, never a store write): it notes what the source holds on the marker (`pendingSync.subtasksHeld`) before the list changes, and the push sends the difference one write at a time (`nextSubtaskWrite` in `lib/subtasks.ts`). Every path that writes a task and then clears its marker runs that step (`pushSubtasks`) first, and a path that gives the task a new page notes `subtasksHeld: []` (#1072: archive, create, move, restore). A write that answers after its task left the page it went out under (a move, a delete) is noted on the page's owner, never on the task (`WrittenUnder`, `tasksStore.routeLateWrite`), and a removal of a page holds while a write under it is on its way (`beginPageWrite`, #1083); `tests/composables/useTaskSync.subtaskPairs.test.ts` is the table of action pairs: a new action or write gets its rows there. A sub task create notes its doubt on the marker before it goes out (`beginSubtaskCreate`, #1084), so a restart looks the item up. A new source with sub tasks implements the adapter's `addSubtask` / `updateSubtask` / `removeSubtask` and delivers `subtasks` with each row's `externalId` from its fetch. A task with sub tasks never moves to a source without them. Notion has them only by the connection's choice (#949: `propertyMapping.subtasks`, read through `subItemChoice`; the capability follows it through `setSourceSubtasks`); before the choice a parent carries its sub-items as the read-only `sourceSubItems`, and only `useNotionSubItems` turns them into rows.
- **Not planned:** "on today's board" means the column getters or `isNotPlanned()`; "a task kan-do holds" (`tasks`, counts, `hasMultipleSources`) includes not-planned tasks. Not the same as `isUnplanned` (ad-hoc work).
- **A Notion capped or two-part list** reaches `mergeTasks` with `partialNotPlanned` and `readInParts` from the adapter's `FetchedTasks`; never merge it without them (the merge would drop held tasks with unpushed edits).
