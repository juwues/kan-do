import { afterEach, describe, expect, it, vi } from 'vitest'
import { installSampleScrollGuard } from '~/dev-tools/ui-catalog/sampleScrollGuard'

describe('installSampleScrollGuard (kd#152, #1165)', () => {
  let release: (() => void) | undefined
  afterEach(() => {
    release?.()
    document.body.innerHTML = ''
    vi.restoreAllMocks()
  })

  it('scrollIntoView inside a sample does nothing, elsewhere it scrolls; releasing gives it back', () => {
    document.body.innerHTML = '<div data-kd-sample><button id="in">a</button></div><button id="out">b</button>'
    const original = vi.fn()
    Element.prototype.scrollIntoView = original
    release = installSampleScrollGuard()
    document.getElementById('in')!.scrollIntoView()
    expect(original).not.toHaveBeenCalled()
    document.getElementById('out')!.scrollIntoView()
    expect(original).toHaveBeenCalledTimes(1)
    release()
    release = undefined
    expect(Element.prototype.scrollIntoView).toBe(original)
  })

  it('focus() inside a sample or a stage never scrolls, but still takes the focus; elsewhere the options pass through', () => {
    document.body.innerHTML = '<div data-kd-sample><div data-kd-stage><input id="in"></div></div><input id="out">'
    const original = HTMLElement.prototype.focus
    const seen: Array<FocusOptions | undefined> = []
    HTMLElement.prototype.focus = function (this: HTMLElement, options?: FocusOptions) { seen.push(options); original.call(this, options) }
    const before = HTMLElement.prototype.focus
    release = installSampleScrollGuard()
    document.getElementById('in')!.focus()
    expect(document.activeElement?.id).toBe('in')
    expect(seen.at(-1)).toEqual({ preventScroll: true })
    document.getElementById('out')!.focus({ preventScroll: false })
    expect(document.activeElement?.id).toBe('out')
    expect(seen.at(-1)).toEqual({ preventScroll: false })
    release()
    release = undefined
    expect(HTMLElement.prototype.focus).toBe(before)
    HTMLElement.prototype.focus = original
  })
})
