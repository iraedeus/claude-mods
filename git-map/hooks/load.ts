// Reading a repository into a Snapshot, shared by the hooks module (through
// `$.process.run`) and the popup TUI (through node's child_process).

import { layout, nearestVisible, parseLog, parseRefs, parseStatus, visibleNodes } from './graph'
import type { Operation, Snapshot, Status, Zoom } from './graph'
import type { Details, Model } from './view'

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

  const [headRes, branchRes, refsRes, statusRes, operation] = await Promise.all([
    run(['rev-parse', '-q', '--verify', 'HEAD'], root),
    run(['symbolic-ref', '-q', '--short', 'HEAD'], root),
    run(
      [
        'for-each-ref',
        '--format=%(objectname)%09%(refname)%09%(upstream:track)',
        'refs/heads',
        'refs/remotes/origin',
      ],
      root,
    ),
    run(['--no-optional-locks', 'status', '--porcelain=v1'], root),
    loadOperation(read, gitDir),
  ])
  const headHash = headRes.exitCode === 0 ? headRes.stdout.trim() : null
  const branch = branchRes.exitCode === 0 ? branchRes.stdout.trim() : null
  const refs = parseRefs(refsRes.stdout)

  let commits: Snapshot['commits'] = []
  if (headHash !== null || refs.length > 0) {
    const logRes = await run(
      [
        'log',
        '--topo-order',
        `-n${LOG_LIMIT}`,
        '--format=%H%x09%P%x09%s',
        '--branches',
        '--remotes=origin',
        ...(headHash === null ? [] : ['HEAD']),
      ],
      root,
    )
    if (logRes.exitCode !== 0) return { error: logRes.stderr.trim() || 'git log failed' }
    commits = parseLog(logRes.stdout)
  }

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
      isTruncated: commits.length >= LOG_LIMIT,
    },
  }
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

export async function loadDetails(run: Run, root: string, hash: string): Promise<Details> {
  const [meta, stat] = await Promise.all([
    run(
      [
        'show',
        '-s',
        '--date=format:%Y-%m-%d %H:%M',
        '--format=%H%x1f%an%x1f%ad%x1f%ar%x1f%s%x1f%b',
        hash,
      ],
      root,
    ),
    run(['show', '--shortstat', '--format=', hash], root),
  ])
  if (meta.exitCode !== 0) throw new Error(meta.stderr)
  const [full = hash, author = '', date = '', relative = '', subject = '', body = ''] =
    meta.stdout.replace(/\n+$/, '').split('\x1f')
  const shortstat = stat.stdout.trim()
  const count = (re: RegExp) => Number(re.exec(shortstat)?.[1] ?? 0)
  return {
    hash: full,
    author,
    date,
    relative,
    subject,
    body: body.trim(),
    stat: shortstat,
    files: count(/(\d+) files? changed/),
    insertions: count(/(\d+) insertions?\(\+\)/),
    deletions: count(/(\d+) deletions?\(-\)/),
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
    // The reftable backend keeps every ref here; the folder changes with them.
    `${s.commonDir}/reftable`,
  ]
}

/**
 * The folders of the refs the graph shows, walked whole: a ref in a subfolder
 * (`feat/x`, `origin/me/fix`) changes that subfolder and not these, and a
 * commit in another worktree moves its branch's ref and nothing of this
 * worktree's own.
 */
export function refFolders(s: GitDirs): string[] {
  return [`${s.commonDir}/refs/heads`, `${s.commonDir}/refs/remotes/origin`]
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

export function buildModel(s: Snapshot, zoom: Zoom): Model {
  const keep = new Set(s.refs.map(r => r.hash))
  if (s.head.hash !== null) keep.add(s.head.hash)
  const nodes = visibleNodes(s.commits, zoom, keep)
  const { lines, width } = layout(nodes, s.head.hash)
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
