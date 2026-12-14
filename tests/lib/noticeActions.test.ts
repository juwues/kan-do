// @vitest-environment node
/**
 * #1230: a notice's action pair. The main action is soft, every further one ghost, both neutral, whatever the call site passes.
 */
import { describe, expect, it } from 'vitest'
import { NOTICE_MAIN, NOTICE_QUIET, noticeActions } from '~/lib/noticeActions'

describe('noticeActions (#1230)', () => {
  it('makes the first action soft and the others ghost, all neutral', () => {
    const [main, second, third] = noticeActions({ label: 'Neuen Tag planen' }, { label: 'Schließen' }, { label: 'Mehr' })
    expect(main).toMatchObject({ label: 'Neuen Tag planen', color: 'neutral', variant: 'soft' })
    expect(second).toMatchObject({ label: 'Schließen', color: 'neutral', variant: 'ghost' })
    expect(third).toMatchObject({ label: 'Mehr', color: 'neutral', variant: 'ghost' })
  })

  it('keeps label, handler and test id, and overrides a look the call site passes', () => {
    const onClick = () => {}
    const [main, second] = noticeActions(
      { label: 'A', color: 'primary', variant: 'link', onClick, 'data-testid': 'a' } as never,
      { label: 'B', variant: 'link' },
    )
    expect(main).toMatchObject({ label: 'A', color: 'neutral', variant: 'soft', onClick, 'data-testid': 'a' })
    expect(second).toMatchObject({ label: 'B', color: 'neutral', variant: 'ghost' })
  })

  it('a lone action is the soft main action', () => {
    expect(noticeActions({ label: 'Details' })).toEqual([{ label: 'Details', color: 'neutral', variant: 'soft' }])
  })

  it('names the two looks once for a notice that places its own buttons (#1234)', () => {
    expect(NOTICE_MAIN).toEqual({ color: 'neutral', variant: 'soft' })
    expect(NOTICE_QUIET).toEqual({ color: 'neutral', variant: 'ghost' })
  })
})
