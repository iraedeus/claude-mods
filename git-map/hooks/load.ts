// Reading a repository into a Snapshot, shared by the hooks module (through
// `$.process.run`) and the popup TUI (through node's child_process).

import { layout, nearestVisible, parseLog, parseRefs, parseStatus, visibleNodes } from './graph'
import type { Snapshot, Status, Zoom } from './graph'
import type { Details, Model } from './view'

export type RunResult = { exitCode: number; stdout: string; stderr: string }
export type Run = (args: string[], cwd: string) => Promise<RunResult>

export const LOG_LIMIT = 1500

export async function loadSnapshot(
  run: Run,
  cwd: string,
): Promise<{ snap: Snapshot } | { error: string }> {
  const where = await run(
    ['rev-parse', '--path-format=absolute', '--show-toplevel', '--git-dir', '--git-common-dir'],
    cwd,
  )
  if (where.exitCode !== 0) return { error: `No git repository here: ${cwd}` }
  const [root = cwd, gitDir = '', commonDir = gitDir] = where.stdout.trim().split('\n')

  const [headRes, branchRes, refsRes, statusRes] = await Promise.all([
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
      isTruncated: commits.length >= LOG_LIMIT,
    },
  }
}

export async function loadStatus(run: Run, root: string): Promise<Status | null> {
  const res = await run(['--no-optional-locks', 'status', '--porcelain=v1'], root)
  return res.exitCode === 0 ? parseStatus(res.stdout) : null
}

export function sameStatus(a: Status, b: Status): boolean {
  return a.staged === b.staged && a.modified === b.modified && a.untracked === b.untracked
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
