import { afterEach, describe, expect, it } from 'vitest'
import { cssLength, isModalOpen, opacityUpTo, readNativeNavState, tapTarget, tappableIds, type NativeNavState, type Rgb, type VeilStyle } from '~/lib/nativeNav'

/**
 * #1332: the web half of the native Liquid Glass bar reads AppNav's live boxes and state for the native layer, and a
 * native tap clicks only an element the last posted state named. jsdom lays nothing out, so each element gets its box.
 */
const toRgb = (color: string): Rgb | null => (color ? [1, 2, 3] : null)
/** jsdom cannot resolve a pseudo element: tests that are not about the veil read none */
const noVeil = () => null

function setBox(el: Element, x: number, y: number, w: number, h: number) {
  (el as HTMLElement).getBoundingClientRect = () => ({ x, y, width: w, height: h, top: y, left: x, right: x + w, bottom: y + h, toJSON: () => ({}) }) as DOMRect
}

/** AppNav's DOM in the shape of components/nav/AppNav.vue (iOS: an icon in each place) */
function mountBar({ third = false, dot = false, open = false, recap = false } = {}) {
  document.body.innerHTML = `
    <nav data-testid="app-nav">
      <div class="app-nav-group">
        <div class="app-nav-pill" data-testid="app-nav-pill">
          <span class="app-nav-indicator"></span>
          ${recap
            ? '<div class="app-nav-seg"><a class="app-nav-place" data-testid="app-nav-place-recap" aria-current="page"><span class="app-nav-place-icon" data-icon="i-ph-sun-horizon-fill"></span>Rückblick</a></div>'
            : `<div class="app-nav-seg app-nav-pair">
                 <a class="app-nav-place" data-testid="app-nav-place-all"><span class="app-nav-place-icon" data-icon="i-ph-list-checks"></span>Alle</a>
                 <a class="app-nav-place" data-testid="app-nav-place-board" aria-current="page"><span class="app-nav-place-icon" data-icon="i-ph-kanban-fill"></span>Heute</a>
               </div>`}
          <a class="app-nav-place" data-testid="app-nav-place-statistics"><span class="app-nav-place-icon" data-icon="i-ph-chart-bar"></span>Statistik</a>
          ${third ? '<div class="app-nav-third" style="opacity: 0.5"><a class="app-nav-place app-nav-third-link" data-testid="app-nav-place-more"><span class="app-nav-third-label"><span class="app-nav-place-icon" data-icon="i-ph-gear"></span>Einstellungen</span></a></div>' : ''}
        </div>
        <button class="app-nav-more ${open ? 'is-open' : ''}" aria-label="Mehr" data-testid="app-nav-more">${dot ? '<span data-slot="base" style="background-color: orange"></span>' : ''}</button>
        <div class="app-nav-focus"><button class="board-view-trigger" aria-label="Ansicht" data-testid="view-trigger"></button></div>
      </div>
    </nav>`
  const nav = document.querySelector<HTMLElement>('[data-testid="app-nav"]')!
  setBox(nav.querySelector('.app-nav-pill')!, 40, 780, 240, 62)
  setBox(nav.querySelector('.app-nav-indicator')!, 124, 784, 80, 54)
  let x = 44
  for (const place of nav.querySelectorAll('a.app-nav-place')) { setBox(place, x, 784, 76, 54); x += 80 }
  setBox(nav.querySelector('[data-testid="app-nav-more"]')!, 286, 780, 62, 62)
  setBox(nav.querySelector('[data-testid="view-trigger"]')!, 354, 780, 62, 62)
  return nav
}

afterEach(() => { document.body.innerHTML = '' })

describe('readNativeNavState (#1332)', () => {
  it('reports each place with id, label, icon key, selected state and box, plus the pill and the indicator', () => {
    const state = readNativeNavState(mountBar(), document, toRgb, true, noVeil)
    expect(state.visible).toBe(true)
    expect(state.waiting).toBe(true)
    expect(state.pill).toEqual({ x: 40, y: 780, w: 240, h: 62 })
    expect(state.indicator).toEqual({ box: { x: 124, y: 784, w: 80, h: 54 }, opacity: 1 })
    expect(state.places.map(p => [p.id, p.label, p.icon, p.selected])).toEqual([
      ['app-nav-place-all', 'Alle', 'all', false],
      ['app-nav-place-board', 'Heute', 'board', true],
      ['app-nav-place-statistics', 'Statistik', 'statistics', false],
    ])
    expect(state.places[1]!.box).toEqual({ x: 124, y: 784, w: 76, h: 54 })
    expect(state.tint).toEqual([1, 2, 3])
    expect(state.icons).toBe(true)
  })

  it('Rückblick stands in for Alle and Heute while the recap is open', () => {
    const state = readNativeNavState(mountBar({ recap: true }), document, toRgb, false, noVeil)
    expect(state.places.map(p => [p.id, p.icon, p.selected])).toEqual([
      ['app-nav-place-recap', 'recap', true],
      ['app-nav-place-statistics', 'statistics', false],
    ])
  })

  it('the third segment carries its page icon and its growing fade', () => {
    const state = readNativeNavState(mountBar({ third: true }), document, toRgb, false, noVeil)
    const third = state.places.find(p => p.id === 'app-nav-place-more')!
    expect(third).toMatchObject({ icon: 'settings', label: 'Einstellungen', opacity: 0.5 })
  })

  it('⋯ and the view button: label, box, open state and the status dot with its colour', () => {
    const closed = readNativeNavState(mountBar(), document, toRgb, false, noVeil)
    expect(closed.more).toEqual({ id: 'app-nav-more', label: 'Mehr', box: { x: 286, y: 780, w: 62, h: 62 }, open: false, dot: null })
    expect(closed.view).toMatchObject({ id: 'view-trigger', label: 'Ansicht', open: false, dot: null })

    const state = readNativeNavState(mountBar({ open: true, dot: true }), document, toRgb, false, noVeil)
    expect(state.more).toMatchObject({ open: true, dot: [1, 2, 3] })
  })

  it('the drag fade of the bar reaches the native layer as opacity', () => {
    const nav = mountBar()
    nav.style.opacity = '0.4'
    expect(readNativeNavState(nav, document, toRgb, false, noVeil).opacity).toBe(0.4)
  })

  it('a route without the bar reports an invisible, empty bar', () => {
    const state = readNativeNavState(null, document, toRgb, false, noVeil)
    expect(state).toMatchObject({ visible: false, places: [], more: null, view: null, pill: null })
  })

  it('a sheet or dialog hides the bar; a popover panel does not', () => {
    const nav = mountBar()
    const panel = document.createElement('div')
    panel.setAttribute('data-reka-popper-content-wrapper', '')
    panel.innerHTML = '<div role="dialog">Mehr</div>'
    document.body.append(panel)
    setBox(panel.firstElementChild!, 200, 500, 180, 260)
    expect(readNativeNavState(nav, document, toRgb, false, noVeil).visible).toBe(true)

    const sheet = document.createElement('div')
    sheet.setAttribute('role', 'dialog')
    document.body.append(sheet)
    setBox(sheet, 0, 100, 390, 744)
    expect(isModalOpen(document)).toBe(true)
    expect(readNativeNavState(nav, document, toRgb, false, noVeil).visible).toBe(false)

    // A closed dialog left in the DOM (no box) does not count
    setBox(sheet, 0, 0, 0, 0)
    expect(readNativeNavState(nav, document, toRgb, false, noVeil).visible).toBe(true)
  })

  describe('the blur behind the bar (#1358)', () => {
    /** The resolved `::before` of the phone bar: rises 40px above the nav, fades out at its top edge */
    const phoneVeil: VeilStyle = { top: -40, right: 0, bottom: 0, left: 0, opacity: 1, fade: 40, dir: 'to top' }

    it('posts the veil box from the nav box and the pseudo element insets, its fade and the edge it fades out at', () => {
      const nav = mountBar()
      setBox(nav, 0, 770, 390, 74)
      const state = readNativeNavState(nav, document, toRgb, false, () => phoneVeil)
      expect(state.veil).toEqual({ box: { x: 0, y: 730, w: 390, h: 114 }, fade: 40, edge: 'top', opacity: 1, holes: [] })
    })

    it('the iPad row hangs its veil below the bar and fades out at the bottom', () => {
      const nav = mountBar()
      setBox(nav, 0, 0, 1024, 64)
      const state = readNativeNavState(nav, document, toRgb, false, () => ({ top: 0, right: 0, bottom: -28, left: 0, opacity: 1, fade: 28, dir: 'to bottom' }))
      expect(state.veil).toEqual({ box: { x: 0, y: 0, w: 1024, h: 92 }, fade: 28, edge: 'bottom', opacity: 1, holes: [] })
    })

    it('the veil follows the drag fade: its own opacity times the bar\'s', () => {
      const nav = mountBar()
      setBox(nav, 0, 770, 390, 74)
      nav.style.opacity = '0.5'
      const state = readNativeNavState(nav, document, toRgb, false, () => ({ ...phoneVeil, opacity: 0.4 }))
      expect(state.veil?.opacity).toBe(0.2)
    })

    it('no veil without a bar, without a pill, when it cannot be read, or when it has no area', () => {
      expect(readNativeNavState(null, document, toRgb, false, () => phoneVeil).veil).toBeNull()
      const nav = mountBar()
      setBox(nav, 0, 770, 390, 74)
      expect(readNativeNavState(nav, document, toRgb, false, () => null).veil).toBeNull()
      expect(readNativeNavState(nav, document, toRgb, false, () => ({ ...phoneVeil, fade: Number.NaN })).veil).toBeNull()
      setBox(nav, 0, 770, 0, 0)
      expect(readNativeNavState(nav, document, toRgb, false, () => ({ ...phoneVeil, top: 0 })).veil).toBeNull()
      nav.querySelector('.app-nav-pill')!.remove()
      setBox(nav, 0, 770, 390, 74)
      expect(readNativeNavState(nav, document, toRgb, false, () => phoneVeil).veil).toBeNull()
    })

    it('a toast, the intro hint or a popover reaching into the veil stays clear of the blur, with its corner radius', () => {
      const nav = mountBar()
      setBox(nav, 0, 770, 390, 74)
      const layers = document.createElement('div')
      layers.innerHTML = `
        <ol class="kando-toaster"><li style="border-top-left-radius: 12px"></li></ol>
        <div class="intro-hint"><section></section></div>
        <div data-reka-popper-content-wrapper><div role="dialog"></div></div>`
      document.body.append(layers)
      setBox(layers.querySelector('li')!, 16, 700, 358, 60)
      setBox(layers.querySelector('section')!, 16, 200, 358, 160)
      setBox(layers.querySelector('[role="dialog"]')!, 200, 560, 180, 190)
      const state = readNativeNavState(nav, document, toRgb, false, () => phoneVeil)
      // The hint sits far above the veil (y 730 to 844) and is not posted; the toast and the popover reach into it
      expect(state.veil?.holes).toEqual([
        { box: { x: 16, y: 700, w: 358, h: 60 }, r: 12 },
        { box: { x: 200, y: 560, w: 180, h: 190 }, r: 0 },
      ])
    })

    it('no native veil while web content shares the bar row (the iPad brand): the CSS blur stays', () => {
      const nav = mountBar()
      setBox(nav, 0, 0, 1024, 64)
      const brand = document.createElement('a')
      brand.dataset.testid = 'app-nav-brand'
      nav.prepend(brand)
      setBox(brand, 24, 10, 90, 44)
      const read = () => ({ top: 0, right: 0, bottom: -28, left: 0, opacity: 1, fade: 28, dir: 'to bottom' })
      expect(readNativeNavState(nav, document, toRgb, false, read).veil).toBeNull()
      // A brand hidden by the layout (the phone) does not count
      setBox(brand, 0, 0, 0, 0)
      expect(readNativeNavState(nav, document, toRgb, false, read).veil).not.toBeNull()
    })

    it('the fade never exceeds the veil', () => {
      const nav = mountBar()
      setBox(nav, 0, 770, 390, 74)
      expect(readNativeNavState(nav, document, toRgb, false, () => ({ ...phoneVeil, fade: 500 })).veil?.fade).toBe(114)
    })

    it('cssLength reads px and rem, anything else as NaN', () => {
      expect(cssLength('2.5rem', 16)).toBe(40)
      expect(cssLength(' 28px', 16)).toBe(28)
      expect(cssLength('0', 16)).toBe(0)
      expect(Number.isNaN(cssLength('calc(1rem + 2px)', 16))).toBe(true)
      expect(Number.isNaN(cssLength('', 16))).toBe(true)
    })
  })

  it('opacityUpTo multiplies the fades up to and including the stop element', () => {
    const nav = mountBar({ third: true })
    nav.querySelector<HTMLElement>('.app-nav-pill')!.style.opacity = '0.5'
    const third = nav.querySelector('[data-testid="app-nav-place-more"]')!
    expect(opacityUpTo(third, nav.querySelector('.app-nav-pill')!)).toBe(0.25)
  })
})

describe('tapTarget (#1332): a native tap clicks only what the last state named', () => {
  it('returns the web element of a posted place, ⋯ or view id', () => {
    const nav = mountBar()
    const state = readNativeNavState(nav, document, toRgb, false, noVeil)
    expect(tapTarget(nav, state, 'app-nav-place-statistics')?.textContent).toContain('Statistik')
    expect(tapTarget(nav, state, 'app-nav-more')).toBe(nav.querySelector('[data-testid="app-nav-more"]'))
    expect(tapTarget(nav, state, 'view-trigger')).toBe(nav.querySelector('[data-testid="view-trigger"]'))
  })

  it('ignores an id that was not posted, a non-string, a missing state and a hidden bar', () => {
    const nav = mountBar()
    const state = readNativeNavState(nav, document, toRgb, false, noVeil)
    expect(tapTarget(nav, state, 'app-nav-pill')).toBeNull()
    expect(tapTarget(nav, state, 'app-nav-place-recap')).toBeNull()
    expect(tapTarget(nav, state, '"] , body [data-testid="')).toBeNull()
    expect(tapTarget(nav, state, 42)).toBeNull()
    expect(tapTarget(nav, null, 'app-nav-more')).toBeNull()
    expect(tapTarget(null, state, 'app-nav-more')).toBeNull()
    const hidden: NativeNavState = { ...state, visible: false }
    expect(tappableIds(hidden).size).toBe(0)
    expect(tapTarget(nav, hidden, 'app-nav-more')).toBeNull()
  })

  it('a segment that is leaving (inert while it shrinks) takes no native tap, as it takes no web tap', () => {
    const nav = mountBar({ third: true })
    const state = readNativeNavState(nav, document, toRgb, false, noVeil)
    nav.querySelector('.app-nav-third')!.setAttribute('inert', '')
    expect(tapTarget(nav, state, 'app-nav-place-more')).toBeNull()
    expect(tapTarget(nav, state, 'app-nav-place-statistics')).not.toBeNull()
  })

  it('an id posted before a route change is refused once the place left the bar', () => {
    const nav = mountBar({ third: true })
    const before = readNativeNavState(nav, document, toRgb, false, noVeil)
    expect(tapTarget(nav, before, 'app-nav-place-more')).not.toBeNull()
    nav.querySelector('.app-nav-third')!.remove()
    const after = readNativeNavState(nav, document, toRgb, false, noVeil)
    expect(tapTarget(nav, after, 'app-nav-place-more')).toBeNull()
  })
})
