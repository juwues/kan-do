// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { componentApi } from '../../scripts/component-api.mjs'

const sfc = (script: string, template = '<div />') => `<template>${template}</template>\n<script setup lang="ts">\n${script}\n</script>\n`

describe('componentApi: props', () => {
  it('reads an inline type literal with optional members, types as written and JSDoc', () => {
    const api = componentApi(sfc(`
const props = defineProps<{
  /** The row to show. */
  row: ManifestRow
  viewport?: 'desktop' | 'mobile'
}>()`))
    expect(api.props).toEqual([
      { name: 'row', type: 'ManifestRow', required: true, default: '', description: 'The row to show.' },
      { name: 'viewport', type: "'desktop' | 'mobile'", required: false, default: '', description: '' },
    ])
    expect(api.unresolved).toBe('')
  })

  it('reads a local interface and the defaults of withDefaults', () => {
    const api = componentApi(sfc(`
interface Props {
  /**
   * Heading level.
   * Two lines.
   */
  level?: 2 | 4
  full?: boolean
  items?: string[]
}
const props = withDefaults(defineProps<Props>(), { level: 2, full: false, items: () => [] })`))
    expect(api.props).toEqual([
      { name: 'level', type: '2 | 4', required: false, default: '2', description: 'Heading level. Two lines.' },
      { name: 'full', type: 'boolean', required: false, default: 'false', description: '' },
      { name: 'items', type: 'string[]', required: false, default: '() => []', description: '' },
    ])
  })

  it('reads an exported type alias of an object type', () => {
    const api = componentApi(sfc(`export type Props = { label: string }\ndefineProps<Props>()`))
    expect(api.props.map(prop => prop.name)).toEqual(['label'])
  })

  it('reads the runtime object form', () => {
    const api = componentApi(sfc(`
const props = defineProps({
  /** Optional override. */
  headline: { type: String, default: undefined },
  count: { type: Number, required: true },
  tasks: { type: Array as PropType<Task[]>, default: () => [] },
  flag: Boolean,
})`))
    expect(api.props).toEqual([
      { name: 'headline', type: 'String', required: false, default: 'undefined', description: 'Optional override.' },
      { name: 'count', type: 'Number', required: true, default: '', description: '' },
      { name: 'tasks', type: 'Task[]', required: false, default: '() => []', description: '' },
      { name: 'flag', type: 'Boolean', required: false, default: '', description: '' },
    ])
  })

  it('names a props type it cannot read instead of guessing', () => {
    const imported = componentApi(sfc(`import type { ButtonProps } from '@nuxt/ui'\ndefineProps<ButtonProps>()`))
    expect(imported.props).toEqual([])
    expect(imported.unresolved).toBe('ButtonProps')
    const extended = componentApi(sfc(`interface Props extends Base { a: string }\ndefineProps<Props>()`))
    expect(extended.props.map(prop => prop.name)).toEqual(['a'])
    expect(extended.unresolved).toBe('Base')
  })

  it('has no props without defineProps', () => {
    expect(componentApi(sfc('const a = 1'))).toEqual({ props: [], emits: [], models: [], slots: [], unresolved: '' })
  })
})

describe('componentApi: emits, models, slots', () => {
  it('reads emits in the call-signature and the named-tuple form', () => {
    const calls = componentApi(sfc(`const emit = defineEmits<{\n  (e: 'close'): void\n  /** Picked a value. */\n  (e: 'pick', value: string, index: number): void\n}>()`))
    expect(calls.emits).toEqual([
      { name: 'close', payload: '', description: '' },
      { name: 'pick', payload: 'value: string, index: number', description: 'Picked a value.' },
    ])
    const tuples = componentApi(sfc(`const emit = defineEmits<{ select: [id: string]; clear: [] }>()`))
    expect(tuples.emits).toEqual([
      { name: 'select', payload: 'id: string', description: '' },
      { name: 'clear', payload: '', description: '' },
    ])
    expect(componentApi(sfc(`defineEmits(['done', 'cancel'])`)).emits.map(emit => emit.name)).toEqual(['done', 'cancel'])
  })

  it('reads one call signature that names several events', () => {
    const union = componentApi(sfc(`const emit = defineEmits<{ (e: 'back' | 'next'): void }>()`))
    expect(union.emits.map(emit => emit.name)).toEqual(['back', 'next'])
  })

  it('reads defineModel: the default model and named ones, with their types', () => {
    const api = componentApi(sfc(`
const open = defineModel<boolean>('open', { default: false })
const value = defineModel<string>({ required: true })
const raw = defineModel('raw')`))
    expect(api.models).toEqual([
      { name: 'open', type: 'boolean', required: false, default: 'false' },
      { name: 'modelValue', type: 'string', required: true, default: '' },
      { name: 'raw', type: '', required: false, default: '' },
    ])
  })

  it('reads the slots of the template and of defineSlots, once each', () => {
    const api = componentApi(sfc(
      `defineSlots<{ default(props: { item: Task }): any; footer?: () => any }>()`,
      '<div><slot /><header><slot name="title" :text="t" /></header><slot name="footer" /><template v-if="a"><slot name="title" /></template></div>',
    ))
    expect(api.slots).toEqual([
      { name: 'default', props: 'item: Task' },
      { name: 'footer', props: '' },
      { name: 'title', props: 'text' },
    ])
  })

  it('reads an Options-API-free SFC without script setup', () => {
    expect(componentApi('<template><slot /></template>')).toEqual({ props: [], emits: [], models: [], slots: [{ name: 'default', props: '' }], unresolved: '' })
  })
})

describe('componentApi: named types and odd shapes (review of #1203)', () => {
  it('reads emits and slots declared as a local interface or type alias', () => {
    const api = componentApi(sfc(`
interface Emits {
  (e: 'update:open', value: boolean): void
  /** The picked action. */
  (e: 'action', id: string): void
}
type Slots = { default(props: { item: Task }): any }
const emit = defineEmits<Emits>()
defineSlots<Slots>()`))
    expect(api.emits).toEqual([
      { name: 'update:open', payload: 'value: boolean', description: '' },
      { name: 'action', payload: 'id: string', description: 'The picked action.' },
    ])
    expect(api.slots).toEqual([{ name: 'default', props: 'item: Task' }])
    expect(api.unresolved).toBe('')
  })

  it('names an emits or slots type it cannot read', () => {
    expect(componentApi(sfc(`import type { E } from './e'\ndefineEmits<E>()`)).unresolved).toBe('E')
    expect(componentApi(sfc(`import type { S } from './s'\ndefineSlots<S>()`)).unresolved).toBe('S')
    expect(componentApi(sfc(`import type { P, E } from './t'\ndefineProps<P>()\ndefineEmits<E>()`)).unresolved).toBe('P, E')
  })

  it('skips a spread in the defaults of withDefaults and in a runtime emits object', () => {
    const api = componentApi(sfc(`
const base = { a: 1 }
withDefaults(defineProps<{ a?: number, b?: string }>(), { ...base, b: 'x' })
defineEmits({ ...other, done: null })`))
    expect(api.props.map(prop => [prop.name, prop.default])).toEqual([['a', ''], ['b', "'x'"]])
    expect(api.emits.map(emit => emit.name)).toEqual(['done'])
  })
})

describe('componentApi on real components', () => {
  const read = (path: string) => componentApi(readFileSync(join(__dirname, '../..', path), 'utf8'))

  it('lists the props of a real component with a local Props type', () => {
    const api = read('components/ui/SegmentedChoice.vue')
    expect(api.props.length).toBeGreaterThan(0)
    expect(api.unresolved).toBe('')
  })

  it('lists the runtime props of BoardColumn', () => {
    const api = read('components/board/BoardColumn.vue')
    expect(api.props.find(prop => prop.name === 'yesterdayCount')).toMatchObject({ type: 'Number', default: '0' })
  })
})
