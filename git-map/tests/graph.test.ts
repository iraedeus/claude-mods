import { expect, test } from 'claude-code/testing'

import {
  isSessionCommit,
  layout,
  nearestVisible,
  parseBehindTrunk,
  parseLog,
  parseRefs,
  parseStatus,
  parseWorktrees,
  renderPlain,
  visibleNodes,
  windowStart,
  withWorkLine,
} from '../hooks/graph'

/** Log lines as `LOG_FORMAT` gives them, from `hash parents subject` rows. */
const log = (rows: [string, string, string][]) =>
  rows.map(([hash, parents, subject]) => `${hash}\t${parents}\t1000\tme@x\t${subject}`).join('\n')

// The sketch: main at the root, feat-2 forks off with one commit,
// feat-1 (HEAD) with two.
const LOG = log([
  ['E', 'D', 'second on feat-1'],
  ['D', 'B', 'first on feat-1'],
  ['C', 'B', 'on feat-2'],
  ['B', 'A', 'shared'],
  ['A', '', 'root'],
])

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
  const commits = parseLog(log([['M', 'B F', 'merge'], ['F', 'A', 'f'], ['B', 'A', 'b'], ['A', '', 'a']]))
  const { lines } = layout(visibleNodes(commits, 'all', new Set()), null)

  expect(renderPlain(lines)).toEqual(['○', '├─╮', '│ ○', '○ │', '├─╯', '○'])
})

test('parses the log: committer time and email, a tab kept in the subject', async () => {
  expect(parseLog('a\tb c\t1700\tme@x\tfix:\tthe tab\n')).toEqual([
    { hash: 'a', parents: ['b', 'c'], time: 1700, committer: 'me@x', subject: 'fix:\tthe tab' },
  ])
})

test('parses refs: upstreams, every remote but its HEAD, tags at their commit', async () => {
  const refs = parseRefs(
    [
      'a\trefs/heads/main\t[ahead 2, behind 1]\torigin/main\t',
      'e\trefs/heads/feat\t\t\t',
      'b\trefs/remotes/origin/main\t\t\t',
      'b\trefs/remotes/origin/HEAD\t\t\t',
      'c\trefs/remotes/upstream/main\t\t\t',
      'd\trefs/tags/v1\t\t\t',
      // An annotated tag: its own object, then the commit it names.
      't\trefs/tags/v2\t\t\tf',
    ].join('\n'),
  )
  const base = { upstream: null, ahead: 0, behind: 0, behindTrunk: 0 }

  expect(refs).toEqual([
    { ...base, name: 'main', kind: 'local', hash: 'a', upstream: 'origin/main', ahead: 2, behind: 1 },
    { ...base, name: 'feat', kind: 'local', hash: 'e' },
    { ...base, name: 'origin/main', kind: 'remote', hash: 'b' },
    { ...base, name: 'upstream/main', kind: 'remote', hash: 'c' },
    { ...base, name: 'v1', kind: 'tag', hash: 'd' },
    { ...base, name: 'v2', kind: 'tag', hash: 'f' },
  ])
})

test('reads how far each branch is behind the trunk', async () => {
  const behind = parseBehindTrunk('main\t0 0\nfeat/x\t2 5\nodd\t\n')
  expect([...behind]).toEqual([
    ['main', 0],
    ['feat/x', 5],
  ])
})

test('lists the other worktrees, not this one and not a bare repository', async () => {
  const out = [
    'worktree /r\nHEAD aaa\nbranch refs/heads/main',
    'worktree /r/.wt/agent-1\nHEAD bbb\nbranch refs/heads/agent/one',
    'worktree /tmp/probe\nHEAD ccc\ndetached',
    'worktree /srv/bare.git\nbare',
    '',
  ].join('\n\n')
  expect(parseWorktrees(out, '/r')).toEqual([
    { path: '/r/.wt/agent-1', name: 'agent-1', head: 'bbb', branch: 'agent/one' },
    { path: '/tmp/probe', name: 'probe', head: 'ccc', branch: null },
  ])
})

test('the uncommitted changes are a row above HEAD, in its lane', async () => {
  const lines = layout(visibleNodes(parseLog(LOG), 'all', new Set()), 'D').lines
  expect(renderPlain(withWorkLine(lines, 'D'))).toEqual(['○', '◌', '@', '│ ○', '├─╯', '○', '○'])
  // HEAD not drawn: nothing to add it to.
  expect(withWorkLine(lines, 'Z')).toEqual(lines)
})

test('a session commit is a recent one by this user', async () => {
  const c = { time: 2000, committer: 'me@x' }
  expect(isSessionCommit(c, 1000, 'me@x')).toBe(true)
  expect(isSessionCommit(c, 3000, 'me@x')).toBe(false)
  // Fetched from someone else during the session: not this session's.
  expect(isSessionCommit(c, 1000, 'you@x')).toBe(false)
  expect(isSessionCommit(c, 1000, null)).toBe(true)
  expect(isSessionCommit(c, null, 'me@x')).toBe(false)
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

test('three branches meeting at one fork: the nearer corner becomes a junction', async () => {
  const commits = parseLog(log([['B', 'A', 'b'], ['C', 'A', 'c'], ['D', 'A', 'd'], ['A', '', 'a']]))
  const { lines } = layout(visibleNodes(commits, 'all', new Set()), null)

  expect(renderPlain(lines)).toEqual(['○', '│ ○', '│ │ ○', '├─┴─╯', '○'])
})

test('a merge of three parents opens both lanes from one row', async () => {
  const commits = parseLog(log([['M', 'A B C', 'octopus'], ['C', 'A', 'c'], ['B', 'A', 'b'], ['A', '', 'a']]))
  const { lines } = layout(visibleNodes(commits, 'all', new Set()), null)

  expect(renderPlain(lines)[1]).toBe('├─┬─╮')
})
