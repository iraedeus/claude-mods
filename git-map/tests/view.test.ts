import { expect, test } from 'claude-code/testing'

import type { Snapshot } from '../hooks/graph'
import { buildModel } from '../hooks/load'
import { badgeOf, buildFrame, inTerminalColors, terminalColor } from '../hooks/view'

const SNAP: Snapshot = {
  root: '/work/demo',
  gitDir: '/work/demo/.git',
  commonDir: '/work/demo/.git',
  commits: [{ hash: 'e1f2a3b4c5', parents: [], subject: 'Initial commit' }],
  refs: [
    { name: 'feat-1', kind: 'local', hash: 'e1f2a3b4c5', ahead: 2, behind: 1 },
    { name: 'origin/main', kind: 'remote', hash: 'e1f2a3b4c5', ahead: 0, behind: 0 },
  ],
  head: { hash: 'e1f2a3b4c5', branch: 'feat-1' },
  status: { staged: 0, modified: 1, untracked: 0 },
  isTruncated: false,
}

const text = (line: { t: string }[]) => line.map(s => s.t).join('')

test('the badge names the branch, how far it is from upstream and a dirty tree', async () => {
  expect(badgeOf(SNAP)).toEqual([
    { t: 'feat-1', c: 'claude' },
    { t: ' ↑2', c: 'success' },
    { t: ' ↓1', c: 'warning' },
    { t: ' *', c: 'warning' },
  ])
})

test('a clean branch in sync is its name alone; a detached HEAD its hash', async () => {
  const clean = { ...SNAP, refs: [], status: { staged: 0, modified: 0, untracked: 0 } }
  expect(text(badgeOf(clean))).toBe('feat-1')
  expect(text(badgeOf({ ...clean, head: { hash: 'e1f2a3b4c5', branch: null } }))).toBe('e1f2a3b')
  expect(text(badgeOf({ ...clean, head: { hash: null, branch: null } }))).toBe('no commits')
})

test('in Claude Code the colors are the terminal palette, not the theme', async () => {
  expect(terminalColor('suggestion')).toBe('blue')
  expect(terminalColor('success')).toBe('green')
  expect(terminalColor('warning')).toBe('yellow')
  expect(terminalColor('claude')).toBe('redBright')
  expect(terminalColor('inactive')).toBe('gray')
  // A name already the terminal's, or one the map does not know, passes.
  expect(terminalColor('cyan')).toBe('cyan')
  expect(terminalColor(undefined)).toBeUndefined()
  expect(inTerminalColors([[{ t: 'main', c: 'claude', b: 1 }, { t: ' ' }]])).toEqual([
    [{ t: 'main', c: 'redBright', b: 1 }, { t: ' ' }],
  ])
})

test('a bare frame leaves the header out: the window border names the branch', async () => {
  const model = buildModel(SNAP, 'all')
  const input = {
    snap: SNAP,
    model,
    selected: 0,
    zoom: 'all' as const,
    isDetailsOpen: false,
    isHelpOpen: false,
    details: undefined,
    columns: 60,
    rows: 3,
    logLimit: 1500,
    footer: 'none' as const,
  }
  const bare = buildFrame({ ...input, isBare: true })
  expect(bare.lines.length).toBe(3)
  expect(text(bare.lines[0] ?? [])).toMatch(/Initial commit/)
  expect(bare.hashes[0]).toBe('e1f2a3b4c5')
  // The pane keeps its header and the blank row under it.
  expect(text(buildFrame(input).lines[0] ?? [])).toMatch(/^demo +feat-1/)
})
