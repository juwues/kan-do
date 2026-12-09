// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { keyPaths, missingFrom, splitMissing, stubPropertyType } from './shapeDrift'

describe('shape drift helpers (#982)', () => {
  it('lists key paths, array items as []', () => {
    expect([...keyPaths({ a: { b: 1 }, c: [{ d: null }] })].sort()).toEqual(['a', 'a.b', 'c', 'c[].d'])
  })

  it('names the stub paths no real sample has, and accepts extra real keys', () => {
    const real = [{ id: 1, select: { name: 'x', color: 'red', id: 'i' } }, { id: 2, select: null }]
    expect(missingFrom({ id: 1, select: { name: 'x' } }, real)).toEqual([])
    expect(missingFrom({ id: 1, select: { nane: 'x', color: 'red' } }, real)).toEqual(['select.nane'])
  })

  it('reports a path below an always-empty real array as uncovered, not invented (#995)', () => {
    const stub = { multi_select: [{ name: 'x', nane: 'y' }], extra: 1 }
    expect(splitMissing(stub, [{ multi_select: [] }])).toEqual({ uncovered: ['multi_select[].name', 'multi_select[].nane'], invented: ['extra'] })
    expect(splitMissing(stub, [{ multi_select: [] }, { multi_select: [{ name: 'a' }] }])).toEqual({ uncovered: [], invented: ['extra', 'multi_select[].nane'] })
  })

  it('reads the property type from `type` or from the value key', () => {
    expect(stubPropertyType({ id: 'p', type: 'status', status: {} })).toBe('status')
    expect(stubPropertyType({ select: { name: 'Today' } })).toBe('select')
  })
})
