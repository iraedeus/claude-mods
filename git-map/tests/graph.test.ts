import { expect, test } from 'claude-code/testing'

import {
  layout,
  nearestVisible,
  parseLog,
  parseRefs,
  parseStatus,
  renderPlain,
  visibleNodes,
  windowStart,
} from '../hooks/graph'

// The sketch: main at the root, feat-2 forks off with one commit,
// feat-1 (HEAD) with two.
const LOG = ['E\tD\tsecond on feat-1', 'D\tB\tfirst on feat-1', 'C\tB\ton feat-2', 'B\tA\tshared', 'A\t\troot']
  .join('\n')

test('lays the sketch out: a fork gets its own connector row', async () => {
  const commits = parseLog(LOG)
  expect(commits[0]?.subject).toBe('second on feat-1')
  const nodes = visibleNodes(commits, 'all', new Set())
  const { lines, width } = layout(nodes, 'E')

  expect(renderPlain(lines)).toEqual(['@', '○', '│ ○', '├─╯', '○', '○'])
  expect(width).toBe(3)
})

test('compact zoom folds straight runs and counts them', async () => {
  const commits = parseLog(LOG)
  const nodes = visibleNodes(commits, 'compact', new Set(['E', 'C', 'A']))

  expect(nodes.map(n => n.hash)).toEqual(['E', 'C', 'B', 'A'])
  expect(nodes[0]?.parents).toEqual(['B'])
  expect(nodes[0]?.hidden).toBe(1)
  expect(renderPlain(layout(nodes, 'E').lines)).toEqual(['@', '│ ○', '├─╯', '○', '○'])
  expect(nearestVisible('D', commits, nodes)).toBe('B')
})

test('a merge opens a lane for its second parent below it', async () => {
  // M merges F into main; F forks from A.
  const commits = parseLog(['M\tB F\tmerge', 'F\tA\tf', 'B\tA\tb', 'A\t\ta'].join('\n'))
  const { lines } = layout(visibleNodes(commits, 'all', new Set()), null)

  expect(renderPlain(lines)).toEqual(['○', '├─╮', '│ ○', '○ │', '├─╯', '○'])
})

test('parses refs with their upstream track, dropping origin/HEAD', async () => {
  const refs = parseRefs(
    [
      'a\trefs/heads/main\t[ahead 2, behind 1]',
      'e\trefs/heads/feat\t',
      'b\trefs/remotes/origin/main\t',
      'b\trefs/remotes/origin/HEAD\t',
      'c\trefs/remotes/upstream/main\t',
      'd\trefs/tags/v1\t',
    ].join('\n'),
  )

  expect(refs).toEqual([
    { name: 'main', kind: 'local', hash: 'a', ahead: 2, behind: 1 },
    { name: 'feat', kind: 'local', hash: 'e', ahead: 0, behind: 0 },
    { name: 'origin/main', kind: 'remote', hash: 'b', ahead: 0, behind: 0 },
  ])
})

test('counts staged, modified and untracked files', async () => {
  expect(parseStatus('M  a\n M b\nMM c\n?? d\n')).toEqual({
    staged: 2,
    modified: 2,
    untracked: 1,
    conflicts: 0,
  })
})

test('counts unmerged paths as conflicts, not as staged and modified', async () => {
  expect(parseStatus('UU a\nAA b\nDU c\nM  d\n')).toEqual({
    staged: 1,
    modified: 0,
    untracked: 0,
    conflicts: 3,
  })
})

test('keeps the selection centred in the window', async () => {
  expect(windowStart(0, 100, 10)).toBe(0)
  expect(windowStart(50, 100, 10)).toBe(45)
  expect(windowStart(99, 100, 10)).toBe(90)
  expect(windowStart(3, 5, 10)).toBe(0)
})
