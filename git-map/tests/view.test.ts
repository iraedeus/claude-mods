import { expect, test } from 'claude-code/testing'

import type { Ref, Snapshot } from '../hooks/graph'
import { parseLog } from '../hooks/graph'
import { buildModel } from '../hooks/load'
import {
  buildFrame,
  buildMini,
  filesText,
  findMatch,
  rangeText,
  terminalColor,
} from '../hooks/view'
import type { Details, FrameInput, Line } from '../hooks/view'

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
    commits: parseLog('B\tA\t2000\tme@x\tsecond\nA\t\t500\tme@x\tfirst\n'),
    refs: [],
    head: { hash: 'B', branch: 'main' },
    status: { staged: 1, modified: 2, untracked: 0, conflicts: 0 },
    operation: null,
    stash: 0,
    worktrees: [],
    trunk: null,
    email: 'me@x',
    isTruncated: false,
    ...over,
  }
}

const REBASING = {
  head: { hash: 'B', branch: null },
  status: { staged: 1, modified: 0, untracked: 0, conflicts: 2 },
  operation: { kind: 'rebase' as const, step: 3, total: 7, branch: 'feat' },
}

function bigFrame(s: Snapshot, over: Partial<FrameInput> = {}): string[] {
  const frame = buildFrame({
    snap: s,
    model: buildModel(s, 'all', true),
    selected: 0,
    zoom: 'all',
    isDetailsOpen: false,
    isHelpOpen: false,
    details: undefined,
    columns: 100,
    rows: 20,
    logLimit: 1500,
    footer: 'none',
    since: null,
    search: null,
    mark: null,
    ...over,
  })
  return frame.lines.map(text)
}

function bigHeader(s: Snapshot): string {
  return bigFrame(s)[0] ?? ''
}

function mini(s: Snapshot, columns = 43, since: number | null = null): string[] {
  return buildMini({ snap: s, model: buildModel(s, 'all'), columns, rows: 9, scroll: 0, since }).lines.map(text)
}

function miniHeader(s: Snapshot, columns = 43): string {
  return mini(s, columns)[0] ?? ''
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

const ref = (over: Partial<Ref> & Pick<Ref, 'name' | 'kind' | 'hash'>): Ref => ({
  upstream: null,
  ahead: 0,
  behind: 0,
  behindTrunk: 0,
  ...over,
})

test('glyphs: @ for HEAD, ⌂ for another worktree\'s, ● for the session\'s, in the mini-map too', async () => {
  const s = snapshot({
    commits: parseLog('C\tB\t3000\tme@x\tthird\nB\tA\t2000\tme@x\tsecond\nA\t\t500\tme@x\tfirst\n'),
    head: { hash: 'B', branch: 'main' },
    worktrees: [{ path: '/w/agent-1', name: 'agent-1', head: 'C', branch: null }],
  })
  const lines = mini(s, 43, 1000)
  expect(lines[1]).toMatch(/^⌂ C/)
  expect(lines[2]).toMatch(/^@ B/)
  // Before the session: plain.
  expect(lines[3]).toMatch(/^○ A/)
  expect(mini(s, 43, 2500)[1]).toMatch(/^⌂ C/)
  const noTree = snapshot({ ...s, worktrees: [] })
  expect(mini(noTree, 43, 1000)[1]).toMatch(/^● C/)
})

test('the mini-map keeps to branches: no tags, worktrees or trunk counts', async () => {
  const s = snapshot({
    refs: [
      ref({ name: 'main', kind: 'local', hash: 'B' }),
      ref({ name: 'agent/one', kind: 'local', hash: 'A', behindTrunk: 4 }),
      ref({ name: 'v1.0', kind: 'tag', hash: 'A' }),
    ],
    worktrees: [{ path: '/w/agent-1', name: 'agent-1', head: 'A', branch: 'agent/one' }],
    trunk: 'main',
  })
  expect(mini(s)[2]).toMatch(/^⌂ A \[one\]$/)
  const big = bigFrame(s).find(l => l.includes('first')) ?? ''
  expect(big).toMatch(/\[agent\/one\] ⌂agent-1 main↓4 <v1\.0>$/)
})

test('the window draws the uncommitted changes above HEAD; the mini-map does not', async () => {
  const s = snapshot({ status: { staged: 1, modified: 2, untracked: 3, conflicts: 0 } })
  const lines = bigFrame(s)
  expect(lines[2]).toMatch(/^◌ uncommitted  \+1  ~2  \?3$/)
  expect(lines[3]).toMatch(/^@ B/)
  expect(mini(s)[1]).toMatch(/^@ B/)
  expect(bigFrame(snapshot({ status: { staged: 0, modified: 0, untracked: 0, conflicts: 0 } }))[2]).toMatch(/^@ B/)
})

test('the header counts the stash, the session\'s commits and names the mark', async () => {
  const line = bigFrame(snapshot({ stash: 2 }), { since: 1000, mark: 'A' })[0] ?? ''
  expect(line).toMatch(/≡2 stashed .*mark A · ●1 this session · all commits · 2$/)
})

test('search: subjects or a hash\'s start, case aside, around the end', async () => {
  const s = snapshot({
    commits: parseLog('C\tB\t1\tme@x\tFix parser\nB\tA\t1\tme@x\tdocs\nA\t\t1\tme@x\tparse args\n'),
  })
  const nodes = buildModel(s, 'all').nodes
  expect(findMatch(nodes, 'PARSE', 0, 1)).toBe(2)
  expect(findMatch(nodes, 'parse', 2, 1)).toBe(0)
  expect(findMatch(nodes, 'parse', 0, -1)).toBe(2)
  expect(findMatch(nodes, 'parse', 0, 1, true)).toBe(0)
  expect(findMatch(nodes, 'b', 0, 1)).toBe(1)
  expect(findMatch(nodes, 'nothing', 0, 1)).toBeNull()
  expect(findMatch(nodes, '  ', 0, 1)).toBeNull()
  // The matches are underlined in the window, with their count in the header.
  const header = bigFrame(s, { search: { query: 'parse', isTyping: false } })[0] ?? ''
  expect(header).toMatch(/\/parse 2 found/)
})

test('the range from a mark runs from the older commit to the newer', async () => {
  const s = snapshot()
  expect(rangeText(s, 'B', 'A')).toBe('A..B')
  expect(rangeText(s, 'A', 'B')).toBe('A..B')
})

test('details list the files, the rest counted; files go to the prompt quoted when spaced', async () => {
  const d: Details = {
    hash: 'B',
    isMerge: false,
    author: 'Ada',
    date: '2026-11-29 12:00',
    relative: 'now',
    subject: 'second',
    body: '',
    files: Array.from({ length: 12 }, (_, i) => ({
      path: i === 0 ? 'a file.txt' : `f${i}.ts`,
      insertions: i,
      deletions: 1,
      isBinary: false,
    })),
    insertions: 66,
    deletions: 12,
  }
  const lines = bigFrame(snapshot(), { isDetailsOpen: true, details: d, rows: 40 })
  expect(lines.some(l => /^ {2}\+0 −1  a file\.txt$/.test(l))).toBe(true)
  expect(lines.some(l => /… and 5 more files/.test(l))).toBe(true)
  expect(filesText({ ...d, files: d.files.slice(0, 2) })).toBe('"a file.txt" f1.ts')
})

test('a merge\'s change is against its first parent', async () => {
  const d: Details = {
    hash: 'B', isMerge: true, author: '', date: '', relative: '', subject: 'merge', body: '',
    files: [], insertions: 0, deletions: 0,
  }
  const lines = bigFrame(snapshot(), { isDetailsOpen: true, details: d })
  expect(lines.some(l => l.includes('no changes to its first parent'))).toBe(true)
})
