export type GroupKey =
  | "topic"
  | "activity"
  | "priority"
  | `custom:${string}`;

export interface BoardGroupingState {
  enabled: boolean;
  key: GroupKey | null;
}

export interface GroupingOption {
  value: GroupKey;
  label: string;
}

/** What the lanes of a place split its columns by (#1131); `off` = no lanes */
export type LaneKey = 'off' | 'topic' | 'priority' | 'activity' | 'source'

export const LANE_KEYS: readonly LaneKey[] = ['off', 'topic', 'priority', 'activity', 'source']

/** The board places that keep a view of their own (#354, #1131) */
export type ViewPlace = 'today' | 'all'

/**
 * The view of one place of the board (#1131): what it filters, how it stacks cards and what its lanes split by.
 * Filters (`topics`, `priorities`) belong to the local day in `filterDay` and end with it; stacking and lanes stay.
 */
export interface BoardView {
  /** Picked topics: a card shows when it carries any of them (empty = no topic filter) */
  topics: string[]
  /** Picked priority levels (1-3): a card shows when its level is any of them (empty = no priority filter) */
  priorities: number[]
  /** Local day (`YYYY-MM-DD`) the filters were last changed on; null while none is set */
  filterDay: string | null
  /** "Karten stapeln" and its key, as the board's grouping was before (#135) */
  stack: BoardGroupingState
  lanes: LaneKey
}

/** Both places' views and whether they are linked; while linked, every change is written to both (D6) */
export interface BoardViews {
  today: BoardView
  all: BoardView
  linked: boolean
}

export function plainView(): BoardView {
  return { topics: [], priorities: [], filterDay: null, stack: { enabled: false, key: null }, lanes: 'off' }
}

export function plainViews(): BoardViews {
  return { today: plainView(), all: plainView(), linked: false }
}

export function cloneView(view: BoardView): BoardView {
  return { ...view, topics: [...view.topics], priorities: [...view.priorities], stack: { ...view.stack } }
}

export function cloneViews(views: BoardViews): BoardViews {
  return { today: cloneView(views.today), all: cloneView(views.all), linked: views.linked }
}
