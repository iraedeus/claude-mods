// Pure graph logic: parsing git output, the compact (zoomed-out) view and
// the lane layout. No `$` here, so tests can drive it directly.

export type Commit = { hash: string; parents: string[]; subject: string }

export type Ref = {
  name: string
  kind: 'local' | 'remote'
  hash: string
  /** Commits ahead of / behind its upstream; 0 when in sync or none. */
  ahead: number
  behind: number
}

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
  isTruncated: boolean
}

export type Zoom = 'all' | 'compact'

/** One visible commit, its parents rewritten to visible ones. */
export type Node = { hash: string; parents: string[]; subject: string; hidden: number }

/** One character of the graph; `lane` picks its color, -1 for none. */
export type Glyph = { ch: string; lane: number }

export type GraphLine =
  | { kind: 'commit'; hash: string; lane: number; glyphs: Glyph[] }
  | { kind: 'link'; glyphs: Glyph[] }

export const NODE = '○'
export const HEAD_NODE = '@'

export function parseLog(stdout: string): Commit[] {
  const commits: Commit[] = []
  for (const line of stdout.split('\n')) {
    if (line === '') continue
    const [hash = '', parents = '', ...rest] = line.split('\t')
    if (hash === '') continue
    commits.push({
      hash,
      parents: parents === '' ? [] : parents.split(' '),
      subject: rest.join('\t'),
    })
  }
  return commits
}

/** `for-each-ref --format=%(objectname)%09%(refname)%09%(upstream:track)`. */
export function parseRefs(stdout: string): Ref[] {
  const refs: Ref[] = []
  for (const line of stdout.split('\n')) {
    const [hash = '', full = '', track = ''] = line.split('\t')
    if (hash === '' || full === '') continue
    const ahead = Number(/ahead (\d+)/.exec(track)?.[1] ?? 0)
    const behind = Number(/behind (\d+)/.exec(track)?.[1] ?? 0)
    if (full.startsWith('refs/heads/')) {
      refs.push({ name: full.slice('refs/heads/'.length), kind: 'local', hash, ahead, behind })
    } else if (full.startsWith('refs/remotes/origin/')) {
      const name = full.slice('refs/remotes/'.length)
      if (name !== 'origin/HEAD') refs.push({ name, kind: 'remote', hash, ahead: 0, behind: 0 })
    }
  }
  return refs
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
    nodes.push({ hash: c.hash, parents, subject: c.subject, hidden })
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
