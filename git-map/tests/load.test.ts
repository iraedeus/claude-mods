import { expect, test } from 'claude-code/testing'

import { signatureOf } from '../hooks/load'
import type { StatFs } from '../hooks/load'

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
