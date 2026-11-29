// Pure graph logic: parsing git output, the compact (zoomed-out) view and
// the lane layout. No `$` here, so tests can drive it directly.

export type Commit = {
  hash: string
  parents: string[]
  /** Committer time, seconds since the epoch: a rebase or an amend renews it. */
  time: number
  /** Committer email: whose commit it is, as `user.email` says it. */
  committer: string
  subject: string
}

export type Ref = {
  /** `main`, `origin/main`, `v1.0` */
  name: string
  kind: 'local' | 'remote' | 'tag'
  /** The commit, a tag's peeled. */
  hash: string
  /** A local branch's upstream (`origin/main`), else null. */
  upstream: string | null
  /** Commits ahead of / behind its upstream; 0 when in sync or none. */
  ahead: number
  behind: number
  /** Commits of the trunk this local branch lacks; 0 when none, or not known. */
  behindTrunk: number
}

/** Another worktree of the repository: its folder's name and what it has checked out. */
export type Worktree = { path: string; name: string; head: string | null; branch: string | null }

export type Status = {
  staged: number
  modified: number
  untracked: number
  /** Unmerged paths: a merge, rebase, cherry-pick or stash pop that stopped on them. */
  conflicts: number
}

/** A git command stopped half-way, waiting for `--continue` or `--abort`. */
export type Operation = {
  kind: 'rebase' | 'am' | 'merge' | 'cherry-pick' | 'revert' | 'bisect'
  /** The step it is at and how many there are; null where git keeps no count. */
  step: number | null
  total: number | null
  /** The branch a rebase rewrites (HEAD is detached meanwhile); null otherwise. */
  branch: string | null
}

export type Snapshot = {
  root: string
  gitDir: string
  commonDir: string
  commits: Commit[]
  refs: Ref[]
  head: { hash: string | null; branch: string | null }
  status: Status
  operation: Operation | null
  /** Entries in the stash. */
  stash: number
  /** The other worktrees; this one is HEAD. */
  worktrees: Worktree[]
  /** The branch others are measured against (`main`), or null when none is found. */
  trunk: string | null
  /** `user.email`, whose commits count as the session's; null when unset. */
  email: string | null
  isTruncated: boolean
}

export type Zoom = 'all' | 'compact'

/** One visible commit, its parents rewritten to visible ones. */
export type Node = {
  hash: string
  parents: string[]
  time: number
  committer: string
  subject: string
  hidden: number
}

/** One character of the graph; `lane` picks its color, -1 for none. */
export type Glyph = { ch: string; lane: number }

export type GraphLine =
  | { kind: 'commit'; hash: string; lane: number; glyphs: Glyph[] }
  | { kind: 'link'; glyphs: Glyph[] }
  /** The uncommitted changes, drawn above HEAD as a commit still to come. */
  | { kind: 'work'; glyphs: Glyph[] }

export const NODE = '○'
export const HEAD_NODE = '@'
/** Checked out in another worktree. */
export const WORKTREE_NODE = '⌂'
/** Committed (or rewritten) since the session started. */
export const SESSION_NODE = '●'
export const WORK_NODE = '◌'
const NODES = new Set([NODE, HEAD_NODE, WORKTREE_NODE, SESSION_NODE, WORK_NODE])

export function isNodeGlyph(ch: string): boolean {
  return NODES.has(ch)
}

/** `--format` of the log `parseLog` reads. */
export const LOG_FORMAT = '%H%x09%P%x09%ct%x09%ce%x09%s'

export function parseLog(stdout: string): Commit[] {
  const commits: Commit[] = []
  for (const line of stdout.split('\n')) {
    if (line === '') continue
    const [hash = '', parents = '', time = '', committer = '', ...rest] = line.split('\t')
    if (hash === '') continue
    commits.push({
      hash,
      parents: parents === '' ? [] : parents.split(' '),
      time: Number(time) || 0,
      committer,
      subject: rest.join('\t'),
    })
  }
  return commits
}

/** `--format` of the refs `parseRefs` reads. */
export const REF_FORMAT =
  '%(objectname)%09%(refname)%09%(upstream:track)%09%(upstream:short)%09%(*objectname)'

export function parseRefs(stdout: string): Ref[] {
  const refs: Ref[] = []
  for (const line of stdout.split('\n')) {
    const [object = '', full = '', track = '', upstream = '', peeled = ''] = line.split('\t')
    if (object === '' || full === '') continue
    const ref = { hash: object, upstream: null, ahead: 0, behind: 0, behindTrunk: 0 }
    if (full.startsWith('refs/heads/')) {
      refs.push({
        ...ref,
        name: full.slice('refs/heads/'.length),
        kind: 'local',
        upstream: upstream === '' ? null : upstream,
        ahead: Number(/ahead (\d+)/.exec(track)?.[1] ?? 0),
        behind: Number(/behind (\d+)/.exec(track)?.[1] ?? 0),
      })
    } else if (full.startsWith('refs/remotes/')) {
      const name = full.slice('refs/remotes/'.length)
      // `origin/HEAD` names the remote's default branch, not a branch of its own.
      if (!name.endsWith('/HEAD')) refs.push({ ...ref, name, kind: 'remote' })
    } else if (full.startsWith('refs/tags/')) {
      // An annotated tag points at a tag object; `*objectname` is its commit.
      refs.push({ ...ref, name: full.slice('refs/tags/'.length), kind: 'tag', hash: peeled || object })
    }
  }
  return refs
}

/** `for-each-ref --format=%(refname:short)%09%(ahead-behind:<trunk>) refs/heads`. */
export function parseBehindTrunk(stdout: string): Map<string, number> {
  const behind = new Map<string, number>()
  for (const line of stdout.split('\n')) {
    const [name = '', counts = ''] = line.split('\t')
    const n = Number(counts.split(' ')[1])
    if (name !== '' && Number.isInteger(n)) behind.set(name, n)
  }
  return behind
}

/** `worktree list --porcelain`, all but the one at `root`, and no bare repository. */
export function parseWorktrees(stdout: string, root: string): Worktree[] {
  const trees: Worktree[] = []
  for (const block of stdout.split(/\n\n+/)) {
    let path = ''
    let head: string | null = null
    let branch: string | null = null
    let isBare = false
    for (const line of block.split('\n')) {
      if (line.startsWith('worktree ')) path = line.slice('worktree '.length)
      else if (line.startsWith('HEAD ')) head = line.slice('HEAD '.length)
      else if (line.startsWith('branch refs/heads/')) branch = line.slice('branch refs/heads/'.length)
      else if (line === 'bare') isBare = true
    }
    if (path === '' || path === root || isBare) continue
    trees.push({ path, name: path.slice(path.lastIndexOf('/') + 1), head, branch })
  }
  return trees
}

/** The `XY` of an unmerged path in `status --porcelain`: both sides, or one deleted. */
const UNMERGED = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU'])

export function parseStatus(stdout: string): Status {
  const status: Status = { staged: 0, modified: 0, untracked: 0, conflicts: 0 }
  for (const line of stdout.split('\n')) {
    if (line.length < 2) continue
    const x = line[0]
    const y = line[1]
    if (x === '?' && y === '?') {
      status.untracked++
      continue
    }
    if (UNMERGED.has(line.slice(0, 2))) {
      status.conflicts++
      continue
    }
    if (x !== ' ') status.staged++
    if (y !== ' ') status.modified++
  }
  return status
}

/**
 * Whether a commit is the session's: committed, or rewritten by a rebase or an
 * amend, since `since` (seconds), by this repository's `user.email`.
 */
export function isSessionCommit(
  c: { time: number; committer: string },
  since: number | null,
  email: string | null,
): boolean {
  return since !== null && c.time >= since && (email === null || c.committer === email)
}

export function isDirty(status: Status): boolean {
  return status.staged + status.modified + status.untracked + status.conflicts > 0
}

/**
 * The nodes to draw. `all` keeps every loaded commit; `compact` keeps only
 * the commits in `keep` (refs, HEAD), forks, merges, tips and roots, and
 * folds each straight run between them into its upper node's `hidden` count.
 */
export function visibleNodes(
  commits: readonly Commit[],
  zoom: Zoom,
  keep: ReadonlySet<string>,
): Node[] {
  const byHash = new Map(commits.map(c => [c.hash, c]))
  if (zoom === 'all') {
    return commits.map(c => ({
      hash: c.hash,
      parents: c.parents.filter(p => byHash.has(p)),
      time: c.time,
      committer: c.committer,
      subject: c.subject,
      hidden: 0,
    }))
  }

  const childCount = new Map<string, number>()
  for (const c of commits) {
    for (const p of c.parents) {
      if (byHash.has(p)) childCount.set(p, (childCount.get(p) ?? 0) + 1)
    }
  }
  const isKey = (c: Commit): boolean =>
    keep.has(c.hash) ||
    (childCount.get(c.hash) ?? 0) !== 1 ||
    c.parents.length !== 1 ||
    !byHash.has(c.parents[0] ?? '')

  const resolve = (start: string): { hash: string; skipped: number } | null => {
    let skipped = 0
    let cur = byHash.get(start)
    while (cur !== undefined && !isKey(cur)) {
      skipped++
      cur = byHash.get(cur.parents[0] ?? '')
    }
    return cur === undefined ? null : { hash: cur.hash, skipped }
  }

  const nodes: Node[] = []
  for (const c of commits) {
    if (!isKey(c)) continue
    const parents: string[] = []
    let hidden = 0
    c.parents.forEach((p, i) => {
      const found = resolve(p)
      if (found === null) return
      if (i === 0) hidden = found.skipped
      if (!parents.includes(found.hash)) parents.push(found.hash)
    })
    nodes.push({ hash: c.hash, parents, time: c.time, committer: c.committer, subject: c.subject, hidden })
  }
  return nodes
}

/**
 * Nearest node of `nodes` for a commit that may be hidden: the commit
 * itself, else the first visible commit down its first-parent line.
 */
export function nearestVisible(
  hash: string,
  commits: readonly Commit[],
  nodes: readonly Node[],
): string | null {
  const visible = new Set(nodes.map(n => n.hash))
  const byHash = new Map(commits.map(c => [c.hash, c]))
  let cur: string | undefined = hash
  for (let guard = 0; cur !== undefined && guard < commits.length + 1; guard++) {
    if (visible.has(cur)) return cur
    cur = byHash.get(cur)?.parents[0]
  }
  return null
}

type Link = { lane: number; kind: 'join' | 'open' | 'into' }

/** Draws one connector row: lane `col` linked sideways to each of `links`. */
function linkRow(lanes: readonly (string | null)[], col: number, links: readonly Link[]): Glyph[] {
  const width = Math.max(lanes.length, col + 1, ...links.map(l => l.lane + 1))
  const cells: Glyph[] = []
  for (let i = 0; i < width; i++) {
    cells.push({ ch: lanes[i] !== null && lanes[i] !== undefined ? '│' : ' ', lane: i })
  }
  const gaps: (number | null)[] = cells.map(() => null)
  let left = false
  let right = false
  for (const link of links) {
    const t = link.lane
    const lo = Math.min(col, t)
    const hi = Math.max(col, t)
    for (let i = lo + 1; i < hi; i++) {
      const cell = cells[i]
      if (cell === undefined) continue
      if (cell.ch === '│') cells[i] = { ch: '┼', lane: cell.lane }
      else if (cell.ch === ' ') cells[i] = { ch: '─', lane: t }
    }
    for (let g = lo; g < hi; g++) gaps[g] = t
    const isRight = t > col
    if (isRight) right = true
    else left = true
    const ch =
      link.kind === 'join'
        ? isRight ? '╯' : '╰'
        : link.kind === 'open'
          ? isRight ? '╮' : '╭'
          : isRight ? '┤' : '├'
    cells[t] = { ch, lane: t }
  }
  // A corner another link of this row runs on past is a junction: `├─┴─╯`, not `├─╯─╯`.
  for (const link of links) {
    const side = Math.sign(link.lane - col)
    const isPassed = links.some(
      o => Math.sign(o.lane - col) === side && Math.abs(o.lane - col) > Math.abs(link.lane - col),
    )
    if (!isPassed) continue
    const ch = link.kind === 'join' ? '┴' : link.kind === 'open' ? '┬' : '┼'
    cells[link.lane] = { ch, lane: link.lane }
  }
  cells[col] = { ch: left && right ? '┼' : right ? '├' : '┤', lane: col }
  return toGlyphs(cells, gaps)
}

function toGlyphs(cells: readonly Glyph[], gaps: readonly (number | null)[]): Glyph[] {
  const glyphs: Glyph[] = []
  cells.forEach((cell, i) => {
    glyphs.push(cell)
    if (i < cells.length - 1) {
      const g = gaps[i]
      glyphs.push(g === null || g === undefined ? { ch: ' ', lane: -1 } : { ch: '─', lane: g })
    }
  })
  while (glyphs.length > 0 && glyphs[glyphs.length - 1]?.ch === ' ') glyphs.pop()
  return glyphs
}

/**
 * Lays nodes (newest first, topologically ordered) out in lanes, two columns
 * per lane. Lanes never shift sideways. A branch meeting its fork point gets
 * a `├─╯` row above that commit; a merge opens its second parent's lane in a
 * `├─╮` row below the merge.
 */
export function layout(
  nodes: readonly Node[],
  headHash: string | null,
): { lines: GraphLine[]; width: number } {
  const lanes: (string | null)[] = []
  const lines: GraphLine[] = []

  const active = () => lanes.map((h, i) => ({ ch: h !== null ? '│' : ' ', lane: i }))

  for (const node of nodes) {
    const targets: number[] = []
    lanes.forEach((h, i) => {
      if (h === node.hash) targets.push(i)
    })
    let col: number
    if (targets.length === 0) {
      col = lanes.indexOf(null)
      if (col < 0) {
        col = lanes.length
        lanes.push(null)
      }
    } else {
      col = targets[0] ?? 0
    }

    const joins = targets.slice(1)
    if (joins.length > 0) {
      lines.push({ kind: 'link', glyphs: linkRow(lanes, col, joins.map(lane => ({ lane, kind: 'join' }))) })
      for (const j of joins) lanes[j] = null
    }

    const cells = active()
    while (cells.length <= col) cells.push({ ch: ' ', lane: cells.length })
    cells[col] = { ch: node.hash === headHash ? HEAD_NODE : NODE, lane: col }
    lines.push({
      kind: 'commit',
      hash: node.hash,
      lane: col,
      glyphs: toGlyphs(cells, cells.map(() => null)),
    })

    lanes[col] = node.parents[0] ?? null

    const links: Link[] = []
    for (const p of node.parents.slice(1)) {
      let k = lanes.indexOf(p)
      if (k === col) continue
      if (k >= 0) {
        links.push({ lane: k, kind: 'into' })
        continue
      }
      k = lanes.findIndex((h, i) => h === null && i > col)
      if (k < 0) {
        k = lanes.length
        lanes.push(null)
      }
      lanes[k] = p
      links.push({ lane: k, kind: 'open' })
    }
    if (links.length > 0) {
      // Lanes just opened are drawn by their corner, not as passing lines.
      const opened = new Set(links.filter(l => l.kind === 'open').map(l => l.lane))
      const before = lanes.map((h, i) => (opened.has(i) ? null : h))
      lines.push({ kind: 'link', glyphs: linkRow(before, col, links) })
    }

    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop()
  }

  const width = lines.reduce((max, l) => Math.max(max, l.glyphs.length), 0)
  return { lines, width }
}

/**
 * `lines` with the uncommitted changes drawn just above HEAD's commit, in its
 * lane: HEAD's row with its node as `◌`. Unchanged when HEAD is not drawn.
 */
export function withWorkLine(lines: readonly GraphLine[], headHash: string | null): GraphLine[] {
  const at = lines.findIndex(l => l.kind === 'commit' && l.hash === headHash)
  const head = lines[at]
  if (head === undefined || head.kind !== 'commit') return [...lines]
  const glyphs = head.glyphs.map(g => (isNodeGlyph(g.ch) ? { ch: WORK_NODE, lane: g.lane } : g))
  return [...lines.slice(0, at), { kind: 'work', glyphs }, ...lines.slice(at)]
}

/** First line of the window of `size` lines that keeps `index` centred. */
export function windowStart(index: number, total: number, size: number): number {
  if (total <= size) return 0
  const start = index - Math.floor(size / 2)
  return Math.max(0, Math.min(start, total - size))
}

/** Text form of a layout, for tests and debugging. */
export function renderPlain(lines: readonly GraphLine[]): string[] {
  return lines.map(l => l.glyphs.map(g => g.ch).join(''))
}
