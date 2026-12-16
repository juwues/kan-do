// @vitest-environment node
/** #1310: `ios-scrollviews.sh` turns the lldb lines of a running app into one table per device. */
import { describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const script = resolve(__dirname, '../../scripts/ios-scrollviews-table.awk')
const table = (input: string) => execFileSync('awk', ['-f', script], { input, encoding: 'utf8' }).trimEnd().split('\n').map(l => l.split(/\s+/).join(' '))

const root = (bounces: number, content = '393, 852', bounds = '{0, 0}, {393, 852}') => `WKScrollView bounces=${bounces} alwaysBounceVertical=0 content=NSSize: {${content}} bounds=NSRect: {${bounds}}`
const child = (content: string, bounds: string, bounces = 1, always = 0) => `WKChildScrollView bounces=${bounces} alwaysBounceVertical=${always} content=NSSize: {${content}} bounds=NSRect: {{0, 0}, {${bounds}}}`

describe('scripts/ios-scrollviews-table.awk (#1310)', () => {
  it('prints a header and the root view', () => {
    expect(table(`${root(0)}\n`)).toEqual([
      'view content bounds overflow bounces alwaysBounceV',
      'WKScrollView 393x852 393x852 no 0 0',
    ])
  })

  it('marks a child view whose content is taller than its bounds, with fractions', () => {
    expect(table(`${root(1)}\n${child('393, 1800.5', '393, 640')}\n${child('300, 200', '300, 640', 0, 1)}\n`)).toEqual([
      'view content bounds overflow bounces alwaysBounceV',
      'WKScrollView 393x852 393x852 no 1 0',
      'WKChildScrollView 393x1800.5 393x640 yes 1 0',
      'WKChildScrollView 300x200 300x640 no 0 1',
    ])
  })

  it('prints the root first even when a child was listed before it', () => {
    const out = table(`${child('393, 900', '393, 640')}\n${root(1)}\n`)
    expect(out[1]).toMatch(/^WKScrollView /)
    expect(out[2]).toMatch(/^WKChildScrollView /)
  })

  it('ignores lines that are no scroll view and prints nothing without one', () => {
    expect(table('(lldb) detach\nProcess 123 detached\n')).toEqual([''])
    expect(table('')).toEqual([''])
  })

  it('shows ? for a size it cannot read instead of dropping the view', () => {
    expect(table('WKScrollView bounces=1 alwaysBounceVertical=0 content=<null> bounds=<null>\n')[1]).toBe('WKScrollView ? ? ? 1 0')
  })
})
