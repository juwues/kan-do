/**
 * Entry types of the `/ui` Components part (#66, epic #58 D2): one `catalog/<category>/<Name>.catalog.ts` per
 * component declares its variants, states and content cases as data. The page (`dev-tools/ui-catalog/`) renders them; nothing here is
 * app code, and nothing outside `dev-tools/ui-catalog/` and `scripts/ui-manifest.mjs` imports an entry (the dev-only
 * guarantee of #65: `pages/ui.vue` is removed from every other build, and with it everything it reaches).
 *
 * Entries are plain data (`export default { ... } satisfies CatalogEntry`, only a type import from here), so Node can
 * read them without a bundler: `scripts/ui-manifest.mjs` loads them to put the library components and the variant and
 * state names into the manifest.
 *
 * Overlays (#1154): an entry with `stage` renders each example open on an overlay stage (`dev-tools/ui-catalog/OverlayStage.vue`):
 * the real overlay portalled into a clipped frame inside the sample, over a grey skeleton of its ground (`menu`) or a 1:1
 * window crop with a skeleton page and the scrim (`window`). Nothing an overlay's buttons, links or items do runs there.
 *
 * Description, usage and avoid of a custom component come from its doc block (the manifest); a Nuxt UI component has no
 * doc block, so its entry carries them (`source: 'nuxt-ui'`). Each text lives in exactly one place.
 */

/** Where a component comes from: this repo (`components/`, doc block) or the Nuxt UI library (entry carries the text). */
export type CatalogSource = 'app' | 'nuxt-ui'

/** Labels of a state example: how the component reacts (interaction and status). The test rejects an entry that uses another one. */
export const CATALOG_STATES = ['disabled', 'loading', 'error', 'focus', 'selected', 'open'] as const
export type CatalogState = (typeof CATALOG_STATES)[number]

/**
 * Labels of a content example (#1197): what goes into the component, the stress cases (long German copy, an icon
 * alone, no content). They have their own list and part on the sheet, apart from the states; the test rejects a label
 * in the wrong list.
 */
export const CATALOG_CONTENT = ['long-text', 'icon-only', 'empty'] as const
export type CatalogContentCase = (typeof CATALOG_CONTENT)[number]

/** Same list as the `@kind` and `@category` grammar of the doc blocks (scripts/ui-manifest.mjs). */
export type CatalogKind = 'primitive' | 'component' | 'compound' | 'block'
export type CatalogCategory = 'input' | 'action' | 'navigation' | 'feedback' | 'overlay' | 'display' | 'layout'

/** Copy by i18n key: the page resolves it with the language toggle's locale, so de/en shows the other translation. */
export interface I18nRef {
  $t: string
}

export type CatalogValue = string | number | boolean | null | I18nRef | CatalogValue[] | { [key: string]: CatalogValue }
export type CatalogProps = Record<string, CatalogValue>

/** One rendered sample: props and the default slot of the component. */
/** Which tasks of the demo board (`lib/demo-board.ts`, the content of `?seed=demo`) a board sample receives. */
export type CatalogDemoTasks = 'open' | 'progress' | 'waiting' | 'done' | 'none'
export const CATALOG_DEMO_TASKS: readonly CatalogDemoTasks[] = ['open', 'progress', 'waiting', 'done', 'none']

/** The sample host an entry renders in: `board` = a throwaway Pinia filled with the demo board plus a drag-and-drop provider, so a block that reads the stores renders without touching the real ones (#77, D2). */
export type CatalogHost = 'board'

/** How an overlay entry is shown (#1154): `menu` = menus, popovers, tooltips over a skeleton of their ground; `window` = dialogs, sheets, drawers in a window crop. */
export type CatalogStage = 'menu' | 'window'
export const CATALOG_STAGES: readonly CatalogStage[] = ['menu', 'window']

/**
 * The skeleton a menu-stage example sits on: a card, a sheet or column header, a trigger button (the default) or a list row. Muted bars, no text.
 * `card-tap` is a card that opens its menu as a tap on a real card does (`TaskCardContextMenu`'s reduced list, #1303): it asks the opener the menu hands to its cards.
 */
export type CatalogGround = 'card' | 'card-tap' | 'header' | 'trigger' | 'row'
export const CATALOG_GROUNDS: readonly CatalogGround[] = ['card', 'card-tap', 'header', 'trigger', 'row']

/**
 * How a stage opens its overlay: `open` (default) passes `open: true` and keeps it (the overlay's own `update:open` false is ignored, #1154 D6);
 * `contextmenu` dispatches the synthetic right-click a context menu opens from, at the ground; `mount` renders it as is
 * (open while mounted, or inline) and closes the example on `close`.
 */
export type CatalogOpens = 'open' | 'contextmenu' | 'mount'
export const CATALOG_OPENS: readonly CatalogOpens[] = ['open', 'contextmenu', 'mount']

/** A sample that is not the component alone (#1155): `card-layer` = the component is a layer over a fixture card (a nudge, a burst), so the sample is a frame with that card and the component on it. */
export type CatalogScene = 'card-layer'
export const CATALOG_SCENES: readonly CatalogScene[] = ['card-layer']

export interface CatalogExample {
  /** Unique within the entry; also the fingerprint key. */
  id: string
  /** Shown above the sample; defaults to the id. */
  label?: string
  props?: CatalogProps
  /** Default slot content: text, or an i18n key. */
  slot?: string | I18nRef
  /**
   * The sample is a scene (#1155): `card-layer` draws a TaskCard of the fixture's `task` (a `preview`, so it never nudges or confirms by itself) in a frame and the
   * component over it, like the app layers it over a card. The fixture returns `{ task, layer }`: the card's task and the props of the layer.
   */
  scene?: CatalogScene
  /** The sample plays a one-shot animation that has no resting look: a Replay button remounts it, and it is marked `data-kd-motion` instead of `data-kd-sample`, so the fingerprint and the sample counts skip it. */
  replay?: boolean
  /** Entries with `host: 'board'`: the column of the demo board whose tasks are passed as the `tasks` prop (`none`: an empty list). */
  demoTasks?: CatalogDemoTasks
  /**
   * Name of a fixture (`dev-tools/ui-catalog/fixtures/<name>.ts`): props an entry cannot hold as plain data (Dates, a
   * bitmap, a whole review object) or stores to seed inside the sample host. Its result is merged over `props`.
   */
  fixture?: string
  /** The sample renders open (`open: true` is passed as a prop): a component whose open look is an inline state (a select's list). An overlay entry uses `stage` instead. */
  open?: boolean
  /** The default slot text is the trigger of the component, shown as a button (a bare text node renders nothing as a trigger). */
  trigger?: boolean
  /** Menu stage: the skeleton under the menu (default `trigger`); the default slot of the component is that skeleton. */
  ground?: CatalogGround
  /** Stage: text of named slots (`body`, `content`, `description`), shown as one paragraph each. */
  slots?: Record<string, string | I18nRef>
  /** Stage: the buttons of the `footer` slot, in order; the last one is the primary action. */
  actions?: (string | I18nRef)[]
  /** Window stage (#1165): the point of the example is at the end of a tall overlay (an error below the form, a consent box above the send button): the stage scrolls the overlay's body to its end once it is open. */
  scrollEnd?: boolean
}

export interface CatalogStateExample extends CatalogExample {
  state: CatalogState
}

export interface CatalogContentExample extends CatalogExample {
  case: CatalogContentCase
}

/** The theme-derived matrix of a Nuxt UI component: every combination of the listed theme axes (`color`, `variant`, `size`). */
export interface CatalogMatrix {
  /** Axis names as the merged theme names them. The first two are rows and columns, further axes split the grid into sections. */
  axes: string[]
  /** Props and slot every cell shares. */
  props?: CatalogProps
  slot?: string | I18nRef
  /** Narrows an axis to the listed values in both views, for a theme that keeps keys (Nuxt UI's own, a theme cannot delete one) the app does not use (kd#177, D7). An axis not listed shows everything. */
  only?: Record<string, string[]>
}

export interface CatalogEntry {
  /** Component name as written in a template: `UButton`, `ExternalLink`. For an app component it equals the manifest `name`. */
  component: string
  source: CatalogSource
  /** `nuxt-ui` only; an app component takes these from its doc block. */
  kind?: CatalogKind
  category?: CatalogCategory
  description?: string
  usage?: string
  avoid?: string
  /** Names of other components that cover a neighbouring job (each must have a manifest row). */
  alternatives: string[]
  /** `nuxt-ui` only: the theme the matrix and the axis values are read from (`.nuxt/ui/<theme>.ts` merged with `app.config.ts`). */
  theme?: string
  matrix?: CatalogMatrix
  /** Named variants of an app component (the variants of a Nuxt UI component come from `matrix`). */
  variants?: CatalogExample[]
  /** How the component reacts: disabled, loading, error, focus, selected, open (the States part). */
  states: CatalogStateExample[]
  /** What goes into it (#1197): long German copy, an icon alone, no content (the Content part, after States). */
  content?: CatalogContentExample[]
  /** Store-bound blocks only: render the samples inside this host instead of bare (see `CatalogHost`). */
  host?: CatalogHost
  /** With `host`: the frame is as wide as the sheet (a tile: a 44 rem frame its crop shows the top left of) instead of the board column's 22 rem, for a block with a side rail or two columns that the viewport, not the frame, lays out (#1163: the Notion setup flow). */
  hostWide?: boolean
  /** Overlays (#1154): each example renders open on a stage of this kind; the tile shows the first one alone. */
  stage?: CatalogStage
  /** Stage only: how the overlay opens (default `open`). */
  opens?: CatalogOpens
  /**
   * A block whose buttons and links reach app state its fixture does not cover (#1162: the web export reads the real
   * storage, "Lösen" opens the app's one conflict modal): a click on a button, link or popup trigger of its samples does nothing (the
   * stage's activation rule, `stageGuard.ts`, with popup triggers counted); focus, hover and the look stay. Not needed with `stage` (already inert).
   */
  inertActions?: boolean
  /**
   * A component that shows nothing alone, or only in the frame it belongs to (#1164: ToastLayer is a place inside a
   * dialog, FocusOverlay a layer over its board's Jetzt card, AddTargetSwitch a line in the add sheet's foot): the name of
   * a stand-in `dev-tools/ui-catalog/samples/<sample>.vue` that renders the real component in that frame. The examples'
   * props and fixture go to the stand-in; the manifest row, the texts and the fingerprint key stay the component's.
   */
  sample?: string
  /** A feature part: the route of the screen it lives on (`/statistics`), linked from its page on `/ui`. */
  screen?: string
  /** Why the entry has no live sample (a block that reads a store, a composable or a page's data): shown instead of the samples; variants and states then stay empty. */
  sampleNote?: string
}
