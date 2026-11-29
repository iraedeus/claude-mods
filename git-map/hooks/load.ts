// Reading a repository into a Snapshot, shared by the hooks module (through
// `$.process.run`) and the popup TUI (through node's child_process).

import {
  isDirty,
  layout,
  LOG_FORMAT,
  nearestVisible,
  parseBehindTrunk,
  parseLog,
  parseRefs,
  parseStatus,
  parseWorktrees,
  REF_FORMAT,
  visibleNodes,
  withWorkLine,
} from './graph'
import type { Ref } from './graph'
import type { Operation, Snapshot, Status, Zoom } from './graph'
import type { Details, FileChange, Model } from './view'

export type RunResult = { exitCode: number; stdout: string; stderr: string }
export type Run = (args: string[], cwd: string) => Promise<RunResult>
/** A file's text, or null when it is missing or cannot be read. */
export type ReadText = (path: string) => Promise<string | null>

export const LOG_LIMIT = 1500

export async function loadSnapshot(
  run: Run,
  read: ReadText,
  cwd: string,
): Promise<{ snap: Snapshot } | { error: string }> {
  const where = await run(
    ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'],
    cwd,
  )
  if (where.exitCode !== 0) return { error: `No git repository here: ${cwd}` }
  const [root = cwd, gitDir = '', commonDir = gitDir] = where.stdout.trim().split('\n')

  const [headRes, branchRes, refsRes, statusRes, operation, defaultRes, treesRes, stashLog, emailRes] =
    await Promise.all([
      run(['rev-parse', '-q', '--verify', 'HEAD'], root),
      run(['symbolic-ref', '-q', '--short', 'HEAD'], root),
      run(['for-each-ref', `--format=${REF_FORMAT}`, 'refs/heads', 'refs/remotes', 'refs/tags'], root),
      run(['--no-optional-locks', 'status', '--porcelain=v1'], root),
      loadOperation(read, gitDir),
      run(['symbolic-ref', '-q', '--short', 'refs/remotes/origin/HEAD'], root),
      run(['worktree', 'list', '--porcelain'], root),
      read(`${commonDir}/logs/refs/stash`).catch(() => null),
      run(['config', 'user.email'], root),
    ])
  const headHash = headRes.exitCode === 0 ? headRes.stdout.trim() : null
  const branch = branchRes.exitCode === 0 ? branchRes.stdout.trim() : null
  const worktrees = treesRes.exitCode === 0 ? parseWorktrees(treesRes.stdout, root) : []
  const trunk = trunkOf(parseRefs(refsRes.stdout), defaultRes.exitCode === 0 ? defaultRes.stdout.trim() : '')

  // A detached worktree's commit is on no branch: the log asks for it by name.
  const detached = worktrees.flatMap(w => (w.branch === null && w.head !== null ? [w.head] : []))
  const tips = [...(headHash === null ? [] : ['HEAD']), ...detached]
  const [logRes, trunkRes] = await Promise.all([
    run(['log', '--topo-order', `-n${LOG_LIMIT}`, `--format=${LOG_FORMAT}`, '--branches', '--remotes', ...tips], root),
    trunk === null
      ? null
      : run(['for-each-ref', `--format=%(refname:short)%09%(ahead-behind:${trunk})`, 'refs/heads'], root),
  ])
  // An empty repository has nothing to log yet: that is no error.
  const isEmpty = headHash === null && refsRes.stdout.trim() === ''
  if (logRes.exitCode !== 0 && !isEmpty) return { error: logRes.stderr.trim() || 'git log failed' }
  const commits = logRes.exitCode === 0 ? parseLog(logRes.stdout) : []

  // `ahead-behind` is git 2.41's: an older git leaves the counts at 0.
  const behindTrunk = trunkRes?.exitCode === 0 ? parseBehindTrunk(trunkRes.stdout) : new Map<string, number>()
  const refs = parseRefs(refsRes.stdout).map(r =>
    r.kind === 'local' && r.name !== trunk ? { ...r, behindTrunk: behindTrunk.get(r.name) ?? 0 } : r,
  )

  return {
    snap: {
      root,
      gitDir,
      commonDir,
      commits,
      refs,
      head: { hash: headHash, branch },
      status: parseStatus(statusRes.stdout),
      operation,
      stash: stashLog === null ? 0 : stashLog.split('\n').filter(l => l !== '').length,
      worktrees,
      trunk,
      email: emailRes.exitCode === 0 && emailRes.stdout.trim() !== '' ? emailRes.stdout.trim() : null,
      isTruncated: commits.length >= LOG_LIMIT,
    },
  }
}

/**
 * The branch others are measured against: the local branch `origin/HEAD`
 * names, else that remote branch, else a local `main` or `master`.
 */
export function trunkOf(refs: readonly Ref[], originHead: string): string | null {
  const has = (name: string, kind: Ref['kind']) => refs.some(r => r.name === name && r.kind === kind)
  const short = originHead.startsWith('origin/') ? originHead.slice('origin/'.length) : ''
  if (short !== '' && has(short, 'local')) return short
  if (originHead !== '' && has(originHead, 'remote')) return originHead
  if (has('main', 'local')) return 'main'
  if (has('master', 'local')) return 'master'
  return null
}

export async function loadStatus(run: Run, root: string): Promise<Status | null> {
  const res = await run(['--no-optional-locks', 'status', '--porcelain=v1'], root)
  return res.exitCode === 0 ? parseStatus(res.stdout) : null
}

export function sameStatus(a: Status, b: Status): boolean {
  return (
    a.staged === b.staged &&
    a.modified === b.modified &&
    a.untracked === b.untracked &&
    a.conflicts === b.conflicts
  )
}

/**
 * The command stopped half-way in this worktree, read from the files git keeps
 * for it in `gitDir`, in the order `git status` checks them: a rebase first, as
 * its conflicting step leaves a CHERRY_PICK_HEAD too.
 */
export async function loadOperation(read: ReadText, gitDir: string): Promise<Operation | null> {
  const names = [
    'rebase-merge/head-name',
    'rebase-merge/onto',
    'rebase-merge/msgnum',
    'rebase-merge/end',
    'rebase-apply/head-name',
    'rebase-apply/applying',
    'rebase-apply/next',
    'rebase-apply/last',
    'MERGE_HEAD',
    'CHERRY_PICK_HEAD',
    'REVERT_HEAD',
    'BISECT_START',
  ] as const
  const texts = await Promise.all(names.map(n => read(`${gitDir}/${n}`).catch(() => null)))
  const file = new Map(names.map((n, i) => [n, texts[i]?.trim() ?? null]))
  const has = (n: (typeof names)[number]) => file.get(n) !== null
  const count = (n: (typeof names)[number]) => {
    const t = file.get(n) ?? ''
    return /^\d+$/.test(t) ? Number(t) : null
  }
  const branchOf = (n: (typeof names)[number]) => {
    const t = file.get(n) ?? ''
    return t.startsWith('refs/heads/') ? t.slice('refs/heads/'.length) : null
  }
  const plain = (kind: Operation['kind']): Operation => ({ kind, step: null, total: null, branch: null })

  if (has('rebase-merge/head-name') || has('rebase-merge/onto')) {
    return {
      kind: 'rebase',
      step: count('rebase-merge/msgnum'),
      total: count('rebase-merge/end'),
      branch: branchOf('rebase-merge/head-name'),
    }
  }
  if (has('rebase-apply/next') || has('rebase-apply/last')) {
    const isAm = has('rebase-apply/applying')
    return {
      kind: isAm ? 'am' : 'rebase',
      step: count('rebase-apply/next'),
      total: count('rebase-apply/last'),
      branch: isAm ? null : branchOf('rebase-apply/head-name'),
    }
  }
  if (has('MERGE_HEAD')) return plain('merge')
  if (has('CHERRY_PICK_HEAD')) return plain('cherry-pick')
  if (has('REVERT_HEAD')) return plain('revert')
  if (has('BISECT_START')) return plain('bisect')
  return null
}

/**
 * `show --numstat -z`: `added\tremoved\tpath\0`, or for a rename
 * `added\tremoved\t\0from\0to\0`; `-` for the counts of a binary file.
 */
export function parseNumstat(stdout: string): FileChange[] {
  const tokens = stdout.split('\0')
  const files: FileChange[] = []
  for (let i = 0; i < tokens.length; i++) {
    const token = (tokens[i] ?? '').replace(/^\n+/, '')
    const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(token)
    if (m === null) continue
    let path = m[3] ?? ''
    if (path === '') {
      path = tokens[i + 2] ?? ''
      i += 2
    }
    const isBinary = m[1] === '-'
    files.push({
      path,
      insertions: isBinary ? 0 : Number(m[1]),
      deletions: isBinary ? 0 : Number(m[2]),
      isBinary,
    })
  }
  return files
}

export async function loadDetails(run: Run, root: string, hash: string): Promise<Details> {
  const [meta, stat] = await Promise.all([
    run(
      [
        'show',
        '-s',
        '--date=format:%Y-%m-%d %H:%M',
        '--format=%H%x1f%P%x1f%an%x1f%ad%x1f%ar%x1f%s%x1f%b',
        hash,
      ],
      root,
    ),
    // A merge's change is what it brought to its first parent.
    run(['show', '--numstat', '-z', '--format=', '--diff-merges=first-parent', hash], root),
  ])
  if (meta.exitCode !== 0) throw new Error(meta.stderr)
  const [full = hash, parents = '', author = '', date = '', relative = '', subject = '', body = ''] =
    meta.stdout.replace(/\n+$/, '').split('\x1f')
  const files = stat.exitCode === 0 ? parseNumstat(stat.stdout) : []
  return {
    hash: full,
    isMerge: parents.trim().split(' ').length > 1,
    author,
    date,
    relative,
    subject,
    body: body.trim(),
    files,
    insertions: files.reduce((sum, f) => sum + f.insertions, 0),
    deletions: files.reduce((sum, f) => sum + f.deletions, 0),
  }
}

/** Where a repository keeps what the graph shows: the worktree's own folder and the shared one. */
export type GitDirs = Pick<Snapshot, 'gitDir' | 'commonDir'>

/** Files git rewrites on commit, checkout, reset, fetch and branch changes. */
export function signaturePaths(s: GitDirs): string[] {
  return [
    `${s.gitDir}/HEAD`,
    `${s.gitDir}/logs/HEAD`,
    `${s.gitDir}/index`,
    `${s.commonDir}/packed-refs`,
    `${s.commonDir}/FETCH_HEAD`,
    // A command stopped half-way: these appear with it and go when it ends.
    `${s.gitDir}/MERGE_HEAD`,
    `${s.gitDir}/CHERRY_PICK_HEAD`,
    `${s.gitDir}/REVERT_HEAD`,
    `${s.gitDir}/BISECT_START`,
    `${s.gitDir}/rebase-merge`,
    `${s.gitDir}/rebase-apply`,
    // The stash, and worktrees added or removed.
    `${s.commonDir}/logs/refs/stash`,
    `${s.commonDir}/worktrees`,
    // The reftable backend keeps every ref here; the folder changes with them.
    `${s.commonDir}/reftable`,
  ]
}

/**
 * The folders of the refs the graph shows, walked whole: a ref in a subfolder
 * (`feat/x`, `origin/me/fix`, `v1/rc`) changes that subfolder and not these, and a
 * commit in another worktree moves its branch's ref and nothing of this
 * worktree's own.
 */
export function refFolders(s: GitDirs): string[] {
  return [`${s.commonDir}/refs/heads`, `${s.commonDir}/refs/remotes`, `${s.commonDir}/refs/tags`]
}

/** What `signatureOf` reads; the popup and the mod each give their own. */
export type StatFs = {
  /** A path's mtime, or null when it is missing. */
  mtime: (path: string) => Promise<number | null>
  /** A folder's entries, each file with its mtime; empty when it is missing. */
  entries: (dir: string) => Promise<{ name: string; isDir: boolean; mtimeMs: number }[]>
}

/** The mtimes that say the repository changed: equal while nothing did. */
export async function signatureOf(s: GitDirs, fs: StatFs): Promise<string> {
  const stamps = await Promise.all(signaturePaths(s).map(p => fs.mtime(p)))
  const walk = async (dir: string): Promise<void> => {
    stamps.push(await fs.mtime(dir))
    const entries = [...(await fs.entries(dir))].sort((a, b) => (a.name < b.name ? -1 : 1))
    for (const e of entries) {
      if (e.isDir) await walk(`${dir}/${e.name}`)
      else stamps.push(e.mtimeMs)
    }
  }
  for (const dir of refFolders(s)) await walk(dir)
  return stamps.map(t => (t === null ? '-' : String(t))).join('|')
}

/**
 * The nodes and lines to draw. `withWork` adds the uncommitted changes above
 * HEAD while there are any: the window has room for that row, the mini-map not.
 */
export function buildModel(s: Snapshot, zoom: Zoom, withWork = false): Model {
  const keep = new Set(s.refs.map(r => r.hash))
  if (s.head.hash !== null) keep.add(s.head.hash)
  for (const w of s.worktrees) if (w.head !== null) keep.add(w.head)
  const nodes = visibleNodes(s.commits, zoom, keep)
  const laid = layout(nodes, s.head.hash)
  const lines = withWork && isDirty(s.status) ? withWorkLine(laid.lines, s.head.hash) : laid.lines
  const width = laid.width
  const index = new Map(nodes.map((n, i) => [n.hash, i]))
  const lineOf: number[] = []
  lines.forEach((line, i) => {
    if (line.kind !== 'commit') return
    const n = index.get(line.hash)
    if (n !== undefined) lineOf[n] = i
  })
  return { nodes, lines, width, index, lineOf }
}

/** Index of the node to show as selected: `want`, or the nearest visible commit. */
export function selectedIndex(m: Model, s: Snapshot, want: string | null): number {
  const hash = want ?? s.head.hash
  if (hash !== null) {
    const direct = m.index.get(hash)
    if (direct !== undefined) return direct
    const near = nearestVisible(hash, s.commits, m.nodes)
    if (near !== null) return m.index.get(near) ?? 0
  }
  return 0
}
