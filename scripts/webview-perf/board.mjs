/**
 * A synthetic Local board of `size` tasks for the webview frame-timing profile (docs/perf/2026-12-webview-drag-profile.md).
 * The same stores go into the desktop data file (WKWebView run) and into localStorage (Chromium run), so both engines
 * draw the same board. Task shape as in `scripts/perf-audit.mjs` (titles, topics, notes, timeboxes); one task in Jetzt
 * with time spent and a timebox, so the timer ticks; the rest spread like perf-audit's large board
 * (Offen ~1/2, Wartet ~1/6, Erledigt ~1/3, done today). No real data is read.
 */
export function boardStores(size, { focus = true, jetzt = true } = {}) {
  const now = new Date().toISOString()
  const topics = ['Baustelle Müller', 'Angebote', 'Personal', 'Fuhrpark', 'Buchhaltung', null]
  const tasks = []
  const order = { 0: [], 1: [], 2: [], 3: [] }
  const add = (status, i) => {
    const id = `perf-${status}-${i}`
    tasks.push({
      id, source: 'local', externalId: null, status, title: `Aufgabe ${status}-${i} mit einem etwas längeren Titel`,
      activity: i % 3 ? 'Büro' : 'Vor Ort', topic: topics[i % topics.length], topicColorCode: null, priority: (i % 3) + 1,
      notes: i % 2 ? 'Eine Notiz.\n\n- Punkt eins\n- Punkt zwei' : null, timeBoxSeconds: status === 1 ? 3600 : i % 2 ? 1800 : null,
      timeSpentSeconds: status === 3 ? 1500 : status === 1 ? 600 : 0, timerId: null, custom: {},
      completedAt: status === 3 ? now : null, createdAt: now, updatedAt: now, archivedAt: null, isUnplanned: false,
    })
    order[status].push(id)
  }
  const rest = size - (jetzt ? 1 : 0)
  const waiting = Math.round(rest / 6)
  const done = Math.round(rest / 3)
  const open = rest - waiting - done
  for (let i = 0; i < open; i++) add(0, i)
  if (jetzt) add(1, 0)
  for (let i = 0; i < waiting; i++) add(2, i)
  for (let i = 0; i < done; i++) add(3, i)
  const column = (suffix, status) => ({ idClassSuffix: suffix, taskStatus: status, taskOrder: order[status], taskPositions: {} })
  return {
    'board-store': {
      boardConfig: { sources: { connected: [], default: 'local' } },
      columns: [column('open', 0), column('progress', 1), column('waiting', 2), column('done', 3)],
      grouping: { enabled: false, key: null },
    },
    'tasks-store': {
      carryOverByTaskId: {}, pendingDeletes: {}, tasks, isLoading: false, lastSyncTimestamp: null, archivedTaskIds: [],
      deletedTaskIds: [], pendingTimeUpdates: {}, customPropertyIndexes: {}, taskOperationVersions: {}, batchOperationInProgress: false,
    },
    // floatingNowEnabled off: the pill window loads no page in `tauri dev` (docs/testing/tauri-dev-sandbox.md)
    'settings-store': { focusEnabled: focus, floatingNowEnabled: false },
  }
}

/** The desktop data file envelope (`utils/dataFile/envelope.ts`) around the stores. */
export function envelope(stores) {
  return { schemaVersion: 2, writtenAt: new Date().toISOString(), writtenBy: 'webview-perf', appVersion: '0.0.0', stores }
}

/** localStorage entries (JSON strings) for the web build. */
export function localStorageEntries(stores) {
  return Object.fromEntries(Object.entries(stores).map(([key, value]) => [key, JSON.stringify(value)]))
}
