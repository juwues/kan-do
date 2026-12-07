import { beforeEach, describe, expect, it } from 'vitest'
import {
  FOOTER_LOOK_KEY, cycleFooterLook, footerLook, initFooterLook, parseFooterLook, setFooterLook, stepFooterLook,
} from '~/lib/footerLook'

describe('footer look switch (#1055)', () => {
  beforeEach(() => {
    localStorage.clear()
    delete document.documentElement.dataset.footerLook
  })

  it('reads an unknown or missing value as the default, grey (B)', () => {
    expect(parseFooterLook(null)).toBe('grey')
    expect(parseFooterLook('d')).toBe('grey')
    expect(parseFooterLook('plain')).toBe('plain')
  })

  it('cycles plain, grey, today and wraps in both directions', () => {
    expect(stepFooterLook('plain')).toBe('grey')
    expect(stepFooterLook('grey')).toBe('today')
    expect(stepFooterLook('today')).toBe('plain')
    expect(stepFooterLook('plain', -1)).toBe('today')
  })

  it('starts on grey with nothing stored and puts the look on <html>', () => {
    expect(initFooterLook()).toBe('grey')
    expect(document.documentElement.dataset.footerLook).toBe('grey')
  })

  it('ignores a look stored by an earlier test round (another key), so B shows', () => {
    localStorage.setItem('kando-next-footer-look', 'plain')
    expect(initFooterLook()).toBe('grey')
  })

  it('keeps the choice across a restart', () => {
    setFooterLook('plain')
    expect(localStorage.getItem(FOOTER_LOOK_KEY)).toBe('plain')
    footerLook.value = 'grey'
    expect(initFooterLook()).toBe('plain')
    expect(document.documentElement.dataset.footerLook).toBe('plain')
  })

  it('switches without a reload', () => {
    initFooterLook()
    cycleFooterLook()
    expect(document.documentElement.dataset.footerLook).toBe('today')
    cycleFooterLook(-1)
    expect(document.documentElement.dataset.footerLook).toBe('grey')
  })
})
