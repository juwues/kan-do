// @vitest-environment node
/** #1021: "Speichern" of the tab "Eigenschaften" follows any mapped field, not only the sub tasks one. */
import { describe, it, expect } from 'vitest'
import { propertyMappingDiffers } from '~/utils/notionPropertyMapping'
import type { NotionPropertyMapping } from '~/types/notion'

const saved: NotionPropertyMapping = { title: 'Name', status: 'Status', dueDate: 'Fällig', priority: null }

describe('propertyMappingDiffers', () => {
  it('is false for the same mapping as saved', () => {
    expect(propertyMappingDiffers({ ...saved }, saved)).toBe(false)
  })
  it('treats unset, null and empty alike', () => {
    expect(propertyMappingDiffers({ ...saved, priority: undefined, topic: '' }, saved)).toBe(false)
  })
  it('is true when a field other than the sub tasks one changes', () => {
    expect(propertyMappingDiffers({ ...saved, dueDate: 'Datum' }, saved)).toBe(true)
  })
  it('is false again when the user sets the field back', () => {
    expect(propertyMappingDiffers({ ...saved, dueDate: 'Fällig' }, saved)).toBe(false)
  })
  it('sees the unplanned mapping and the sub tasks field', () => {
    expect(propertyMappingDiffers({ ...saved, unplanned: { mode: 'boolean', propertyName: 'U' } }, saved)).toBe(true)
    expect(propertyMappingDiffers({ ...saved, subtasks: 'Sub-item' }, saved)).toBe(true)
  })
  it('tells an open sub tasks choice from "Kein Feld": choosing no from open is a change (#990 review)', () => {
    const open = { ...saved }
    delete (open as Partial<NotionPropertyMapping>).subtasks
    expect(propertyMappingDiffers({ ...open, subtasks: null }, open)).toBe(true)
    expect(propertyMappingDiffers({ ...saved, subtasks: null }, { ...saved, subtasks: null })).toBe(false)
  })
  it('ignores the additional properties', () => {
    expect(propertyMappingDiffers({ ...saved, customProperties: [{ name: 'x' } as never] }, saved)).toBe(false)
  })
})
