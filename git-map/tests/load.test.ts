import { expect, test } from 'claude-code/testing'

import { loadOperation, parseNumstat, signatureOf, trunkOf } from '../hooks/load'
import type { Ref } from '../hooks/graph'
import type { ReadText, StatFs } from '../hooks/load'

const dirs = { gitDir: '/r/.git/worktrees/wt', commonDir: '/r/.git' }

/** A file system of mtimes: a path ending in `/` is a folder. */
function fakeFs(mtimes: Record<string, number>): StatFs {
  return {
    mtime: async path => mtimes[path] ?? mtimes[`${path}/`] ?? null,
    entries: async dir => {
      const names = new Map<string, { isDir: boolean; mtimeMs: number }>()
      for (const [path, mtimeMs] of Object.entries(mtimes)) {
        if (!path.startsWith(`${dir}/`)) continue
        const [name = '', ...rest] = path.slice(dir.length + 1).split('/')
        if (name === '') continue
        const isDir = rest.length > 0
        names.set(name, { isDir, mtimeMs: isDir ? 0 : mtimeMs })
      }
      return [...names].map(([name, e]) => ({ name, ...e }))
    },
  }
}

const BASE = {
  '/r/.git/worktrees/wt/HEAD': 1,
  '/r/.git/worktrees/wt/logs/HEAD': 1,
  '/r/.git/refs/heads/': 1,
  '/r/.git/refs/heads/main': 1,
  '/r/.git/refs/heads/agent/': 1,
  '/r/.git/refs/heads/agent/y': 1,
  '/r/.git/refs/remotes/origin/': 1,
  '/r/.git/refs/remotes/origin/me/': 1,
  '/r/.git/refs/remotes/origin/me/fix': 1,
}

test('the signature stays while nothing changes', async () => {
  expect(await signatureOf(dirs, fakeFs(BASE))).toBe(await signatureOf(dirs, fakeFs(BASE)))
})

test('a commit in another worktree, on a branch in a folder, changes the signature', async () => {
  // Only agent/y moves: not this worktree's HEAD or reflog, not refs/heads.
  const after = { ...BASE, '/r/.git/refs/heads/agent/': 2, '/r/.git/refs/heads/agent/y': 2 }
  expect(await signatureOf(dirs, fakeFs(after))).not.toBe(await signatureOf(dirs, fakeFs(BASE)))
})

test('a push of a branch in a folder changes the signature', async () => {
  const after = { ...BASE, '/r/.git/refs/remotes/origin/me/fix': 2 }
  expect(await signatureOf(dirs, fakeFs(after))).not.toBe(await signatureOf(dirs, fakeFs(BASE)))
})

test('a new branch in a folder changes the signature', async () => {
  const after = { ...BASE, '/r/.git/refs/heads/agent/': 2, '/r/.git/refs/heads/agent/z': 2 }
  expect(await signatureOf(dirs, fakeFs(after))).not.toBe(await signatureOf(dirs, fakeFs(BASE)))
})

test('a merge that stops on a conflict changes the signature', async () => {
  const after = { ...BASE, '/r/.git/worktrees/wt/MERGE_HEAD': 2 }
  expect(await signatureOf(dirs, fakeFs(after))).not.toBe(await signatureOf(dirs, fakeFs(BASE)))
})

/** A worktree's git folder holding just these files. */
function files(texts: Record<string, string>): ReadText {
  return async path => texts[path.slice(`${dirs.gitDir}/`.length)] ?? null
}

test('no command stopped half-way: no operation', async () => {
  expect(await loadOperation(files({}), dirs.gitDir)).toBeNull()
})

test('a rebase: its step, its count and the branch it rewrites', async () => {
  const read = files({
    'rebase-merge/head-name': 'refs/heads/feat/x\n',
    'rebase-merge/onto': 'abc\n',
    'rebase-merge/msgnum': '3\n',
    'rebase-merge/end': '7\n',
    // A conflicting pick leaves this too: the rebase is what stopped.
    CHERRY_PICK_HEAD: 'def\n',
  })
  expect(await loadOperation(read, dirs.gitDir)).toEqual({
    kind: 'rebase',
    step: 3,
    total: 7,
    branch: 'feat/x',
  })
})

test('a rebase of a detached HEAD names no branch', async () => {
  const read = files({ 'rebase-merge/head-name': 'detached HEAD\n', 'rebase-merge/onto': 'abc' })
  expect((await loadOperation(read, dirs.gitDir))?.branch).toBeNull()
})

test('git am and the apply rebase share rebase-apply', async () => {
  const am = files({ 'rebase-apply/next': '2', 'rebase-apply/last': '5', 'rebase-apply/applying': '' })
  expect(await loadOperation(am, dirs.gitDir)).toEqual({ kind: 'am', step: 2, total: 5, branch: null })
  const rebase = files({
    'rebase-apply/next': '1',
    'rebase-apply/last': '4',
    'rebase-apply/head-name': 'refs/heads/main',
  })
  expect(await loadOperation(rebase, dirs.gitDir)).toEqual({
    kind: 'rebase',
    step: 1,
    total: 4,
    branch: 'main',
  })
})

test('merge, cherry-pick, revert and bisect have no count', async () => {
  for (const [file, kind] of [
    ['MERGE_HEAD', 'merge'],
    ['CHERRY_PICK_HEAD', 'cherry-pick'],
    ['REVERT_HEAD', 'revert'],
    ['BISECT_START', 'bisect'],
  ] as const) {
    expect(await loadOperation(files({ [file]: 'abc\n' }), dirs.gitDir)).toEqual({
      kind,
      step: null,
      total: null,
      branch: null,
    })
  }
})

test('a new tag in a folder, and a stash, change the signature', async () => {
  const tag = { ...BASE, '/r/.git/refs/tags/': 1, '/r/.git/refs/tags/rc/': 2, '/r/.git/refs/tags/rc/v1': 2 }
  const withFolder = { ...BASE, '/r/.git/refs/tags/': 1, '/r/.git/refs/tags/rc/': 1 }
  expect(await signatureOf(dirs, fakeFs(tag))).not.toBe(await signatureOf(dirs, fakeFs(withFolder)))
  const stash = { ...BASE, '/r/.git/logs/refs/stash': 2 }
  expect(await signatureOf(dirs, fakeFs(stash))).not.toBe(await signatureOf(dirs, fakeFs(BASE)))
})

test('reads numstat -z: counts, a binary file, a rename', async () => {
  const out = '3\t1\thooks/view.ts\0-\t-\tdocs/zoom.png\0' + '0\t2\t\0old name.ts\0new name.ts\0'
  expect(parseNumstat(out)).toEqual([
    { path: 'hooks/view.ts', insertions: 3, deletions: 1, isBinary: false },
    { path: 'docs/zoom.png', insertions: 0, deletions: 0, isBinary: true },
    { path: 'new name.ts', insertions: 0, deletions: 2, isBinary: false },
  ])
  expect(parseNumstat('')).toEqual([])
})

test('the trunk: origin/HEAD\'s branch here, else its remote one, else main or master', async () => {
  const ref = (name: string, kind: Ref['kind']): Ref =>
    ({ name, kind, hash: 'a', upstream: null, ahead: 0, behind: 0, behindTrunk: 0 })
  expect(trunkOf([ref('dev', 'local'), ref('origin/dev', 'remote')], 'origin/dev')).toBe('dev')
  expect(trunkOf([ref('origin/dev', 'remote'), ref('main', 'local')], 'origin/dev')).toBe('origin/dev')
  expect(trunkOf([ref('main', 'local')], '')).toBe('main')
  expect(trunkOf([ref('master', 'local')], '')).toBe('master')
  expect(trunkOf([ref('feat', 'local')], '')).toBeNull()
})
