import { afterEach, describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import TaskTimeTracking from '~/components/task/TaskTimeTracking.vue'

let wrapper: VueWrapper | null = null

const render = (props: { spentSeconds: number; boxSeconds?: number | null; suggestion?: number | null }) => {
  wrapper = mount(TaskTimeTracking, { props, attachTo: document.body })
  return wrapper
}

const sentence = (w: VueWrapper) => w.get('[data-testid="time-tracking-sentence"]').text().replace(/\s+/g, ' ')
const input = (w: VueWrapper, id: string) => w.get(`[data-testid="${id}"]`).element as HTMLInputElement

async function edit(w: VueWrapper, which: 'time-spent' | 'timebox', value: string, key: 'Enter' | 'Escape' | 'blur' = 'Enter') {
  await w.get(`[data-testid="${which}-value"]`).trigger('click')
  await nextTick()
  const field = w.get(`[data-testid="${which}-edit-input"]`)
  await field.setValue(value)
  if (key === 'blur') await field.trigger('blur')
  else await field.trigger('keydown', { key })
  await nextTick()
}

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

describe('TaskTimeTracking (#1130)', () => {
  it('with a timebox: the sentence and the line of the used share, no time-left note', () => {
    const w = render({ spentSeconds: 1800, boxSeconds: 3600 })
    expect(sentence(w)).toBe('30 min von 1 h genutzt')
    expect(w.get('[data-testid="time-tracking-line"]').attributes('style')).toContain('--used: 50%')
    expect(w.find('[data-testid="time-over"]').exists()).toBe(false)
    expect(w.text()).not.toContain('übrig')
    expect(w.find('[data-testid="timebox-offer"]').exists()).toBe(false)
  })

  it('over the box: the line full in the warning tone, the note says how far over', () => {
    const w = render({ spentSeconds: 4500, boxSeconds: 3600 })
    expect(sentence(w)).toBe('1 h 15 min von 1 h genutzt')
    const line = w.get('[data-testid="time-tracking-line"]')
    expect(line.classes()).toContain('is-over')
    expect(line.attributes('style')).toContain('--used: 100%')
    const note = w.get('[data-testid="time-over"]')
    expect(note.text()).toBe('15 min über der Timebox')
    expect(note.classes()).toContain('text-warning-700')
  })

  it('without a timebox: "erfasst" and the offer; a chip sets the box in one click', async () => {
    const w = render({ spentSeconds: 0 })
    expect(sentence(w)).toBe('0 min erfasst')
    const offer = w.get('[data-testid="timebox-offer"]')
    expect(offer.attributes('role')).toBe('group')
    expect(offer.text()).toContain('Timebox hinzufügen?')
    expect(w.findAll('[data-testid="timebox-offer-preset"]').map(chip => chip.text())).toEqual(['15 min', '30 min', '60 min'])
    expect(w.get('[data-testid="timebox-offer-custom"]').text()).toBe('Eigene')
    expect(w.get('[data-testid="timebox-offer-custom"]').attributes('aria-label')).toBe('Eigene Dauer')
    await w.findAll('[data-testid="timebox-offer-preset"]')[1]!.trigger('click')
    expect(w.emitted('set-box')).toEqual([[30]])
  })

  it('a suggestion leads the offer and replaces the nearest preset', () => {
    const w = render({ spentSeconds: 0, suggestion: 25 })
    expect(w.get('[data-testid="timebox-offer-suggestion"]').text()).toBe('Vorschlag 25 min')
    expect(w.findAll('[data-testid="timebox-offer-preset"]').map(chip => chip.text())).toEqual(['15 min', '60 min'])
  })

  it('"Eigene" opens a minutes field; Enter sets a valid box', async () => {
    const w = render({ spentSeconds: 0 })
    await w.get('[data-testid="timebox-offer-custom"]').trigger('click')
    await nextTick()
    const field = w.get('[data-testid="timebox-offer-custom-input"]')
    await field.setValue('40')
    await field.trigger('keydown', { key: 'Enter' })
    expect(w.emitted('set-box')).toEqual([[40]])
  })

  it('the values are named buttons around their visible text', () => {
    const w = render({ spentSeconds: 1800, boxSeconds: 3600 })
    expect(w.get('[data-testid="time-spent-value"]').attributes('aria-label')).toBe('Aufgewendete Zeit ändern: 30 min')
    expect(w.get('[data-testid="timebox-value"]').attributes('aria-label')).toBe('Timebox ändern: 1 h')
  })

  it('time spent: Enter and blur save a changed value, Escape cancels, invalid input keeps the old value', async () => {
    const w = render({ spentSeconds: 1800, boxSeconds: 3600 })
    await edit(w, 'time-spent', '45')
    expect(w.emitted('set-spent')).toEqual([[45]])
    expect(w.find('[data-testid="time-spent-edit-input"]').exists()).toBe(false)

    await edit(w, 'time-spent', '90', 'Escape')
    await edit(w, 'time-spent', '-5')
    await edit(w, 'time-spent', 'abc')
    await edit(w, 'time-spent', '10000')
    expect(w.emitted('set-spent')).toEqual([[45]])

    await edit(w, 'time-spent', '20', 'blur')
    expect(w.emitted('set-spent')).toEqual([[45], [20]])
  })

  it('an unchanged field writes nothing (a running total keeps its seconds)', async () => {
    const w = render({ spentSeconds: 1805, boxSeconds: 3600 })
    await edit(w, 'time-spent', '30')
    await edit(w, 'timebox', '60')
    expect(w.emitted('set-spent')).toBeUndefined()
    expect(w.emitted('set-box')).toBeUndefined()
  })

  it('a running timer updates the sentence live and leaves an open field alone', async () => {
    const w = render({ spentSeconds: 600, boxSeconds: 3600 })
    await w.setProps({ spentSeconds: 660 })
    expect(sentence(w)).toContain('11 min')

    await w.get('[data-testid="time-spent-value"]').trigger('click')
    await nextTick()
    await w.get('[data-testid="time-spent-edit-input"]').setValue('25')
    await w.setProps({ spentSeconds: 720 })
    expect(input(w, 'time-spent-edit-input').value).toBe('25')
    await w.get('[data-testid="time-spent-edit-input"]').trigger('keydown', { key: 'Enter' })
    expect(w.emitted('set-spent')).toEqual([[25]])
  })

  it('timebox: a new value saves, 0 or empty removes it, invalid input keeps it', async () => {
    const w = render({ spentSeconds: 0, boxSeconds: 3600 })
    await edit(w, 'timebox', '45')
    await edit(w, 'timebox', '-3')
    await edit(w, 'timebox', '0')
    await edit(w, 'timebox', '')
    expect(w.emitted('set-box')).toEqual([[45], [null], [null]])
  })

  it('Escape stops at the field, so the sheet stays open', async () => {
    const w = render({ spentSeconds: 60, boxSeconds: 3600 })
    let reached = false
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') reached = true }
    document.addEventListener('keydown', onKey)
    await w.get('[data-testid="time-spent-value"]').trigger('click')
    await nextTick()
    input(w, 'time-spent-edit-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    document.removeEventListener('keydown', onKey)
    expect(reached).toBe(false)
  })
})
