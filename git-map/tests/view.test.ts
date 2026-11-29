import { expect, test } from 'claude-code/testing'

import type { Snapshot } from '../hooks/graph'
import { parseLog } from '../hooks/graph'
import { buildModel } from '../hooks/load'
import { buildFrame, buildMini, terminalColor } from '../hooks/view'
import type { Line } from '../hooks/view'

test('in Claude Code the colors are the terminal palette, not the theme', async () => {
  expect(terminalColor('suggestion')).toBe('blue')
  expect(terminalColor('success')).toBe('green')
  expect(terminalColor('warning')).toBe('yellow')
  expect(terminalColor('claude')).toBe('redBright')
  expect(terminalColor('inactive')).toBe('gray')
  // A name already the terminal's, or one the map does not know, passes.
  expect(terminalColor('cyan')).toBe('cyan')
  expect(terminalColor(undefined)).toBeUndefined()
})

const text = (line: Line | undefined) => (line ?? []).map(span => span.t).join('')

function snapshot(over: Partial<Snapshot> = {}): Snapshot {
  return {
    root: '/work/demo',
    gitDir: '/work/demo/.git',
    commonDir: '/work/demo/.git',
    commits: parseLog('B\tA\tsecond\nA\t\tfirst\n'),
    refs: [],
    head: { hash: 'B', branch: 'main' },
    status: { staged: 1, modified: 2, untracked: 0, conflicts: 0 },
    operation: null,
    isTruncated: false,
    ...over,
  }
}

const REBASING = {
  head: { hash: 'B', branch: null },
  status: { staged: 1, modified: 0, untracked: 0, conflicts: 2 },
  operation: { kind: 'rebase' as const, step: 3, total: 7, branch: 'feat' },
}

function bigHeader(s: Snapshot): string {
  const frame = buildFrame({
    snap: s,
    model: buildModel(s, 'all'),
    selected: 0,
    zoom: 'all',
    isDetailsOpen: false,
    isHelpOpen: false,
    details: undefined,
    columns: 100,
    rows: 20,
    logLimit: 1500,
    footer: 'none',
  })
  return text(frame.lines[0])
}

function miniHeader(s: Snapshot, columns = 43): string {
  return text(buildMini({ snap: s, model: buildModel(s, 'all'), columns, rows: 9, scroll: 0 }).lines[0])
}

test('the mini-map keeps its counts while nothing is stopped', async () => {
  expect(miniHeader(snapshot())).toMatch(/^⎇ main +\+1 ~2$/)
})

test('a rebase with conflicts takes the counts\' place in the mini-map', async () => {
  expect(miniHeader(snapshot(REBASING))).toMatch(/^⎇ feat +REBASE 3\/7 ✗2$/)
})

test('in the mini-map a long branch name gives way to the rebase', async () => {
  const long = { ...REBASING, operation: { ...REBASING.operation, branch: 'iraedeus/a-very-long-branch-name' } }
  const line = miniHeader(snapshot(long), 30)
  expect(line).toMatch(/REBASE 3\/7 ✗2$/)
  expect(line).toContain('…')
  expect(Array.from(line).length).toBeLessThanOrEqual(30)
})

test('conflicts left by a stash pop show with no command named', async () => {
  const s = snapshot({ status: { staged: 0, modified: 0, untracked: 0, conflicts: 1 } })
  expect(miniHeader(s)).toMatch(/^⎇ main +✗1$/)
})

test('the window\'s header names the rebased branch, the step and the conflicts', async () => {
  const line = bigHeader(snapshot(REBASING))
  expect(line).toMatch(/^demo  feat  REBASE 3\/7 ✗2 conflicts  \+1 +all commits · 2$/)
})
