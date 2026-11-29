// Pure drawing of one frame: header, the window of graph lines, details,
// help and footer, as lines of styled spans sized to the window exactly.

import {
  HEAD_NODE,
  isDirty,
  isNodeGlyph,
  isSessionCommit,
  NODE,
  SESSION_NODE,
  windowStart,
  WORKTREE_NODE,
} from './graph'
import type { GraphLine, Node, Operation, Ref, Snapshot, Zoom } from './graph'

/** A run of text with one style; short keys keep `Client` props small. */
export type Span = { t: string; c?: string; b?: 1; d?: 1; i?: 1; u?: 1 }
export type Line = Span[]

/** One file a commit changed; a binary file has no line counts. */
export type FileChange = { path: string; insertions: number; deletions: number; isBinary: boolean }

export type Details = {
  hash: string
  /** A merge's files are what it brought to its first parent. */
  isMerge: boolean
  author: string
  date: string
  relative: string
  subject: string
  body: string
  files: FileChange[]
  insertions: number
  deletions: number
}

export type Model = {
  nodes: Node[]
  lines: GraphLine[]
  width: number
  /** node index by hash */
  index: Map<string, number>
  /** line index of each node's commit line, by node index */
  lineOf: number[]
}

/** A search over the subjects and hashes; `isTyping` while its query is typed. */
export type Search = { query: string; isTyping: boolean }

export type FrameInput = {
  snap: Snapshot
  model: Model
  selected: number
  zoom: Zoom
  isDetailsOpen: boolean
  isHelpOpen: boolean
  details: Details | 'loading' | 'error' | undefined
  columns: number
  rows: number
  logLimit: number
  footer: 'keys' | 'none'
  /** When the session started, seconds; its commits are drawn `●`. */
  since: number | null
  search: Search | null
  /** The commit marked with `v`: `i` then types the range from it. */
  mark: string | null
}

export type Frame = {
  lines: Line[]
  /** for each line, the commit hash a click on it selects */
  hashes: (string | null)[]
  /** graph lines shown, for half-page moves */
  graphRows: number
}

export const PALETTE = [
  'suggestion',
  'success',
  'warning',
  'merged',
  'ide',
  'claude',
  'planMode',
  'autoAccept',
] as const

/**
 * The view's color names as the terminal's own: Claude Code paints a theme key
 * from its fixed palette, and a terminal color name from the terminal's scheme.
 */
const TERMINAL: Record<string, string> = {
  suggestion: 'blue',
  success: 'green',
  warning: 'yellow',
  merged: 'magenta',
  ide: 'cyan',
  claude: 'redBright',
  planMode: 'blueBright',
  autoAccept: 'magentaBright',
  error: 'red',
  inactive: 'gray',
}

export function terminalColor(c: string | undefined): string | undefined {
  return c === undefined ? undefined : (TERMINAL[c] ?? c)
}

export const HELP: [string, string][] = [
  ['↑ ↓   j k', 'move'],
  ['PgUp PgDn   u d', 'half a page'],
  ['g  Home', 'back to HEAD'],
  ['p', 'first parent'],
  ['t  Tab', 'next branch or tag'],
  ['⏎  o', 'commit details: files with +added −removed'],
  ['D', 'the whole diff in your pager (tmux only)'],
  ['z', 'all commits ⇄ branches only'],
  ['/ s   n N', 'search subjects and hashes; next, previous match'],
  ['v', 'mark a commit: i then types the range mark..selected'],
  ['i', 'insert the hash (or the range) into the prompt'],
  ['b', 'insert the branch name into the prompt'],
  ['f', 'insert the commit\'s files into the prompt'],
  ['r', 'refresh'],
  ['Esc  x', 'drop the search and the mark (Esc then closes)'],
  ['q', 'close (/gitmap toggles)'],
  ['?  h', 'this help'],
  ['mouse', 'click selects, click again for details, wheel scrolls'],
  ['', ''],
  ['@ ◌', 'HEAD; the uncommitted changes above it'],
  ['●', 'committed (or rewritten) in this session, by you'],
  ['⌂', 'checked out in another worktree'],
]

const DETAILS_ROWS = 5
/** The most files the details list; the rest are counted. */
const MAX_FILES = 8

export function width(s: string): number {
  return Array.from(s).length
}

export function cut(s: string, max: number): string {
  if (max <= 0) return ''
  const chars = Array.from(s)
  if (chars.length <= max) return s
  return max === 1 ? '…' : `${chars.slice(0, max - 1).join('')}…`
}

function lineWidth(line: Line): number {
  return line.reduce((sum, s) => sum + width(s.t), 0)
}

/** Left and right parts on one line, padded between to `columns`. */
function spread(left: Line, right: Line, columns: number): Line {
  const room = columns - lineWidth(left) - lineWidth(right)
  if (room < 1) return fit(left, columns)
  return [...left, { t: ' '.repeat(room) }, ...right]
}

/** Cuts a line to `columns`, an ellipsis on the last span cut. */
function fit(line: Line, columns: number): Line {
  const out: Line = []
  let left = columns
  for (const span of line) {
    if (left <= 0) break
    const w = width(span.t)
    if (w <= left) {
      out.push(span)
      left -= w
    } else {
      out.push({ ...span, t: cut(span.t, left) })
      left = 0
    }
  }
  return out
}

/**
 * A commit's node: `@` for HEAD, `⌂` for another worktree's, `●` for the
 * session's, else `○`; the first that holds wins, so a glyph never says two things.
 */
export function nodeGlyph(s: Snapshot, node: Node, since: number | null): string {
  if (node.hash === s.head.hash) return HEAD_NODE
  if (s.worktrees.some(w => w.head === node.hash)) return WORKTREE_NODE
  if (isSessionCommit(node, since, s.email)) return SESSION_NODE
  return NODE
}

function graphSpans(line: GraphLine, isSelected: boolean, node = NODE): Line {
  const spans: Line = []
  for (const g of line.glyphs) {
    const c = g.lane < 0 ? undefined : PALETTE[g.lane % PALETTE.length]
    const isNode = isNodeGlyph(g.ch)
    const ch = g.ch === NODE ? node : g.ch
    const last = spans[spans.length - 1]
    if (!isNode && last !== undefined && last.c === c && last.b === undefined) {
      last.t += ch
    } else {
      const span: Span = { t: ch }
      if (c !== undefined) span.c = c
      if (isNode && (isSelected || ch === HEAD_NODE || ch === SESSION_NODE)) span.b = 1
      spans.push(span)
    }
  }
  return spans
}

/** Splits `owner/name` so the owner part can be dimmed. */
function nameSpans(name: string, max: number, color: string, isBold: boolean): Line {
  const shown = cut(name, max)
  const slash = shown.lastIndexOf('/')
  const tail: Span = { t: slash < 0 ? shown : shown.slice(slash + 1), c: color }
  if (isBold) tail.b = 1
  if (slash < 0) return [tail]
  return [{ t: shown.slice(0, slash + 1), c: color, d: 1 }, tail]
}

type Badge = {
  ref: Ref | null
  label: string
  color: string
  isBold: boolean
  extra: string
  /** `[name]` for a branch, `<name>` for a tag. */
  open: string
  close: string
}

function badge(ref: Ref | null, label: string, color: string, over: Partial<Badge> = {}): Badge {
  return { ref, label, color, isBold: false, extra: '', open: '[', close: ']', ...over }
}

/**
 * The badges of one commit. The mini-map (`isShort`) has branches and HEAD
 * only: tags, worktrees and the trunk's count are the window's.
 */
function badgesFor(s: Snapshot, hash: string, isShort: boolean): Badge[] {
  const here = s.refs.filter(r => r.hash === hash)
  const locals = here.filter(r => r.kind === 'local')
  const isHead = s.head.hash === hash
  const dirty = isHead && isDirty(s.status) ? '*' : ''
  const badges: Badge[] = []
  if (isHead && s.head.branch === null) {
    badges.push(badge(null, 'HEAD', 'claude', { isBold: true, extra: dirty }))
  }
  const ordered = [...locals].sort((a, b) =>
    a.name === s.head.branch ? -1 : b.name === s.head.branch ? 1 : a.name.localeCompare(b.name),
  )
  for (const r of ordered) {
    const isCurrent = isHead && r.name === s.head.branch
    let extra = isCurrent ? dirty : ''
    const track = `${r.ahead > 0 ? `↑${r.ahead}` : ''}${r.behind > 0 ? `↓${r.behind}` : ''}`
    if (track !== '') extra += ` ${track}`
    if (!isShort) {
      const tree = s.worktrees.find(w => w.branch === r.name)
      if (tree !== undefined) extra += ` ${WORKTREE_NODE}${tree.name}`
      if (r.behindTrunk > 0 && s.trunk !== null) extra += ` ${s.trunk}↓${r.behindTrunk}`
    }
    badges.push(badge(r, r.name, isCurrent ? 'claude' : 'success', { isBold: isCurrent, extra }))
  }
  if (!isShort) {
    for (const w of s.worktrees) {
      if (w.branch === null && w.head === hash) badges.push(badge(null, `${WORKTREE_NODE}${w.name}`, 'ide'))
    }
  }
  for (const r of here) {
    if (r.kind !== 'remote') continue
    // A branch's own upstream at the same commit says nothing new.
    if (locals.some(l => l.upstream === r.name || `origin/${l.name}` === r.name)) continue
    badges.push(badge(r, r.name, 'error'))
  }
  if (!isShort) {
    for (const r of here) {
      if (r.kind === 'tag') badges.push(badge(r, r.name, 'merged', { open: '<', close: '>' }))
    }
  }
  return badges
}

/** `owner/name` → `name`, `upstream/owner/name` → `upstream/name`: room is short in the mini-map. */
function shortName(name: string, isRemote: boolean): string {
  const tail = name.slice(name.lastIndexOf('/') + 1)
  return isRemote ? `${name.slice(0, name.indexOf('/'))}/${tail}` : tail
}

function badgeSpans(badges: readonly Badge[], budget: number, isShort = false): Line {
  if (badges.length === 0 || budget < 6) return []
  const label = (b: Badge) => (isShort ? shortName(b.label, b.ref?.kind === 'remote') : b.label)
  const fixed = badges.reduce((sum, b) => sum + 3 + width(b.extra), 0)
  const fullNames = badges.reduce((sum, b) => sum + width(label(b)), 0)
  const perName =
    fixed + fullNames <= budget
      ? Infinity
      : Math.max(4, Math.floor((budget - fixed) / badges.length))
  const spans: Line = []
  for (const b of badges) {
    spans.push({ t: ` ${b.open}`, c: b.color, d: 1 })
    spans.push(...nameSpans(label(b), perName, b.color, b.isBold))
    spans.push({ t: b.close, c: b.color, d: 1 })
    if (b.extra !== '') spans.push({ t: b.extra, c: 'warning' })
  }
  return fit(spans, budget)
}

/** `3 files  +914 −21  ■■■■■■■■■□`: the change size, green for added, red for removed. */
export function statSpans(d: Details): Line {
  const n = d.files.length
  if (n === 0) return [{ t: d.isMerge ? 'no changes to its first parent' : 'no file changes (empty commit)', d: 1 }]
  const spans: Line = [
    { t: `${n} file${n === 1 ? '' : 's'}` },
    { t: '  ' },
    { t: `+${d.insertions}`, c: 'success', b: 1 },
    { t: ' ' },
    { t: `−${d.deletions}`, c: 'error', b: 1 },
  ]
  const total = d.insertions + d.deletions
  if (total > 0) {
    const cells = 10
    const added = Math.round((cells * d.insertions) / total)
    spans.push({ t: '  ' })
    if (added > 0) spans.push({ t: '■'.repeat(added), c: 'success' })
    if (cells - added > 0) spans.push({ t: '■'.repeat(cells - added), c: 'error' })
  }
  if (d.isMerge) spans.push({ t: '  against its first parent', d: 1 })
  return spans
}

/** `  +12  −3  hooks/view.ts`, the counts in columns as wide as the largest. */
function fileLines(d: Details, max: number, columns: number): Line[] {
  if (max <= 0 || d.files.length === 0) return []
  const shown = d.files.length > max ? d.files.slice(0, max - 1) : d.files
  const plus = Math.max(...shown.map(f => (f.isBinary ? 3 : width(`+${f.insertions}`))))
  const minus = Math.max(...shown.map(f => (f.isBinary ? 0 : width(`−${f.deletions}`))))
  const lines = shown.map(f => {
    const counts: Line = f.isBinary
      ? [{ t: 'bin'.padEnd(plus + 1 + minus), d: 1 }]
      : [
          { t: `+${f.insertions}`.padStart(plus), c: 'success' },
          { t: ' ' },
          { t: `−${f.deletions}`.padStart(minus), c: 'error' },
        ]
    return fit([{ t: '  ' }, ...counts, { t: '  ' }, { t: f.path }], columns)
  })
  const rest = d.files.length - shown.length
  if (rest > 0) lines.push([{ t: `  … and ${rest} more file${rest === 1 ? '' : 's'}`, d: 1 }])
  return lines
}

/** Whether a node matches a search: its subject holds the query, or its hash starts with it. */
export function isMatch(node: Node, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (q === '') return false
  return node.subject.toLowerCase().includes(q) || node.hash.toLowerCase().startsWith(q)
}

/**
 * The next node matching `query`, from `from` on in `step`'s direction and
 * around; `from` itself counts when `isFromIncluded`. Null when none matches.
 */
export function findMatch(
  nodes: readonly Node[],
  query: string,
  from: number,
  step: 1 | -1,
  isFromIncluded = false,
): number | null {
  const n = nodes.length
  for (let k = isFromIncluded ? 0 : 1; k <= n; k++) {
    const i = (((from + step * k) % n) + n) % n
    const node = nodes[i]
    if (node !== undefined && isMatch(node, query)) return i
  }
  return null
}

/** `older..newer` of two commits, by their order in the log (newest first). */
export function rangeText(s: Snapshot, a: string, b: string): string {
  const order = (h: string) => {
    const i = s.commits.findIndex(c => c.hash === h)
    return i < 0 ? Infinity : i
  }
  const [newer, older] = order(a) <= order(b) ? [a, b] : [b, a]
  return `${older.slice(0, 7)}..${newer.slice(0, 7)}`
}

/** The files of a commit as the prompt takes them: paths from the repository's root. */
export function filesText(d: Details): string {
  return d.files.map(f => (/\s/.test(f.path) ? `"${f.path}"` : f.path)).join(' ')
}

function commitLine(
  input: FrameInput,
  line: GraphLine & { kind: 'commit' },
  node: Node,
  isSelected: boolean,
): Line {
  const graph = graphSpans(line, isSelected, nodeGlyph(input.snap, node, input.since))
  const gw = lineWidth(graph)
  const hash = line.hash.slice(0, 7)
  const leftWidth = gw + 1 + width(hash) + 1
  const rest = Math.max(0, input.columns - leftWidth)
  const badges = badgeSpans(badgesFor(input.snap, line.hash, false), Math.floor(rest * 0.55))
  const bw = lineWidth(badges)
  const hidden = node.hidden > 0 ? ` (+${node.hidden})` : ''
  const subjectRoom = Math.max(0, rest - bw - width(hidden) - 1)
  const subject = cut(node.subject, subjectRoom)
  const pad = Math.max(0, rest - width(subject) - width(hidden) - bw)

  const isMarked = input.mark === line.hash
  const hashSpan: Span = isMarked ? { t: hash, c: 'merged', b: 1, u: 1 } : { t: hash, c: 'warning', d: 1 }
  const subjectSpan: Span = { t: subject }
  if (input.search !== null && isMatch(node, input.search.query)) subjectSpan.u = 1
  const body: Line = [{ t: ' ' }, hashSpan, { t: ' ' }, subjectSpan]
  if (hidden !== '') body.push({ t: hidden, d: 1 })
  body.push({ t: ' '.repeat(pad) })
  if (isSelected) for (const s of body) s.i = 1
  return fit([...graph, ...body, ...badges], input.columns)
}

/** The `◌` row above HEAD: what is not committed yet. */
function workLine(input: FrameInput, line: GraphLine): Line {
  const st = input.snap.status
  const spans: Line = [...graphSpans(line, false), { t: ' ' }, { t: 'uncommitted', d: 1 }]
  if (st.conflicts > 0) spans.push({ t: `  ✗${st.conflicts}`, c: 'error', b: 1 })
  if (st.staged > 0) spans.push({ t: `  +${st.staged}`, c: 'success' })
  if (st.modified > 0) spans.push({ t: `  ~${st.modified}`, c: 'warning' })
  if (st.untracked > 0) spans.push({ t: `  ?${st.untracked}`, d: 1 })
  return fit(spans, input.columns)
}

const OPERATION: Record<Operation['kind'], string> = {
  rebase: 'REBASE',
  am: 'AM',
  merge: 'MERGE',
  'cherry-pick': 'CHERRY-PICK',
  revert: 'REVERT',
  bisect: 'BISECT',
}

/**
 * `REBASE 3/7 ✗2 conflicts`: a command stopped half-way and the paths it left
 * unmerged; empty while neither. `isShort` drops the word after the count.
 */
export function alertSpans(s: Snapshot, isShort: boolean): Line {
  const spans: Line = []
  const op = s.operation
  if (op !== null) {
    const step = op.step !== null && op.total !== null ? ` ${op.step}/${op.total}` : ''
    spans.push({ t: `${OPERATION[op.kind]}${step}`, c: 'warning', b: 1 })
  }
  const n = s.status.conflicts
  if (n > 0) {
    if (spans.length > 0) spans.push({ t: ' ' })
    spans.push({ t: isShort ? `✗${n}` : `✗${n} conflict${n === 1 ? '' : 's'}`, c: 'error', b: 1 })
  }
  return spans
}

/** The branch HEAD is on, or the one a rebase rewrites while HEAD is detached. */
function branchName(s: Snapshot): string | null {
  return s.head.branch ?? s.operation?.branch ?? null
}

/** How many commits are the session's, among those loaded. */
export function sessionCount(s: Snapshot, since: number | null): number {
  return since === null ? 0 : s.commits.filter(c => isSessionCommit(c, since, s.email)).length
}

function header(input: FrameInput): Line {
  const s = input.snap
  const left: Line = [
    { t: s.root.split('/').pop() ?? s.root, b: 1 },
    { t: '  ' },
    { t: branchName(s) ?? 'detached HEAD', c: 'claude' },
  ]
  const alert = alertSpans(s, false)
  if (alert.length > 0) left.push({ t: '  ' }, ...alert)
  if (s.status.staged > 0) left.push({ t: `  +${s.status.staged}`, c: 'success' })
  if (s.status.modified > 0) left.push({ t: `  ~${s.status.modified}`, c: 'warning' })
  if (s.status.untracked > 0) left.push({ t: `  ?${s.status.untracked}`, d: 1 })
  if (s.stash > 0) left.push({ t: `  ≡${s.stash} stashed`, d: 1 })

  const right: Line = []
  const sep = () => {
    if (right.length > 0) right.push({ t: ' · ', d: 1 })
  }
  const search = input.search
  if (search !== null && search.query.trim() !== '' && !search.isTyping) {
    const count = input.model.nodes.filter(n => isMatch(n, search.query)).length
    right.push({ t: `/${search.query}`, c: 'suggestion' }, { t: ` ${count} found`, d: 1 })
  }
  if (input.mark !== null) {
    sep()
    right.push({ t: `mark ${input.mark.slice(0, 7)}`, c: 'merged' })
  }
  const mine = sessionCount(s, input.since)
  if (mine > 0) {
    sep()
    right.push({ t: `${SESSION_NODE}${mine} this session`, d: 1 })
  }
  sep()
  const zoom = input.zoom === 'all' ? 'all commits' : 'branches only'
  const count = s.isTruncated ? `last ${input.logLimit}` : `${input.model.nodes.length}`
  right.push({ t: `${zoom} · ${count}`, d: 1 })
  return spread(left, right, input.columns)
}

function detailLines(input: FrameInput, hash: string, maxFiles: number): Line[] {
  const rule: Line = [{ t: '─'.repeat(input.columns), d: 1 }]
  const d = input.details
  if (d === undefined || d === 'loading') {
    return [rule, [{ t: `Loading ${hash.slice(0, 7)}…`, d: 1 }]]
  }
  if (d === 'error') return [rule, [{ t: `Could not read ${hash.slice(0, 7)}`, c: 'error' }]]
  const lines: Line[] = [
    rule,
    fit(
      [
        { t: d.hash.slice(0, 12), c: 'warning' },
        { t: `  ${d.author}  ·  ${d.date}  ·  ${d.relative}`, d: 1 },
      ],
      input.columns,
    ),
    [{ t: cut(d.subject, input.columns), b: 1 }],
  ]
  const body = d.body.split('\n').find(l => l.trim() !== '')
  if (body !== undefined) lines.push([{ t: cut(body.trim(), input.columns), d: 1 }])
  lines.push(fit(statSpans(d), input.columns))
  lines.push(...fileLines(d, maxFiles, input.columns))
  return lines
}

function helpLines(columns: number): Line[] {
  const keyWidth = Math.max(...HELP.map(([k]) => width(k))) + 3
  return HELP.map(([k, what]) =>
    fit([{ t: k.padEnd(keyWidth), c: 'suggestion' }, { t: what }], columns),
  )
}

const FOOTER: Line = [
  { t: '↑↓', c: 'suggestion' },
  { t: ' move  ', d: 1 },
  { t: '⏎', c: 'suggestion' },
  { t: ' details  ', d: 1 },
  { t: '/', c: 'suggestion' },
  { t: ' search  ', d: 1 },
  { t: 'z', c: 'suggestion' },
  { t: ' zoom  ', d: 1 },
  { t: 'v', c: 'suggestion' },
  { t: ' mark  ', d: 1 },
  { t: 'i/b/f', c: 'suggestion' },
  { t: ' → prompt  ', d: 1 },
  { t: '?', c: 'suggestion' },
  { t: ' keys  ', d: 1 },
  { t: 'q', c: 'suggestion' },
  { t: ' close', d: 1 },
]

/** The footer while a search is typed: the query and its keys. */
function searchFooter(search: Search, count: number): Line {
  return [
    { t: '/', c: 'suggestion', b: 1 },
    { t: search.query },
    { t: '▏', c: 'suggestion' },
    { t: `  ${count} found  `, d: 1 },
    { t: '⏎', c: 'suggestion' },
    { t: ' keep  ', d: 1 },
    { t: 'Esc', c: 'suggestion' },
    { t: ' drop', d: 1 },
  ]
}

export function buildFrame(input: FrameInput): Frame {
  const { model, columns, rows } = input
  const out: Line[] = []
  const hashes: (string | null)[] = []
  const push = (line: Line, hash: string | null = null) => {
    out.push(line)
    hashes.push(hash)
  }

  push(header(input))
  push([])

  const footerRows = input.footer === 'keys' ? 2 : 0
  const node = model.nodes[input.selected]
  const selHash = node?.hash ?? null
  // The files get what the graph can spare: it keeps a third of the rows.
  const maxFiles = Math.max(0, Math.min(MAX_FILES, rows - 2 - footerRows - DETAILS_ROWS - Math.ceil(rows / 3)))
  const details = input.isDetailsOpen && selHash !== null ? detailLines(input, selHash, maxFiles) : []
  const detailRows = input.isDetailsOpen ? Math.max(details.length, DETAILS_ROWS) : 0
  const graphRows = Math.max(3, rows - 2 - footerRows - detailRows)

  if (input.isHelpOpen) {
    const help = helpLines(columns).slice(0, graphRows)
    for (const line of help) push(line)
    for (let i = help.length; i < graphRows; i++) push([])
  } else if (model.lines.length === 0) {
    push([{ t: 'No commits yet.', d: 1 }])
    for (let i = 1; i < graphRows; i++) push([])
  } else {
    const selLine = model.lineOf[input.selected] ?? 0
    const start = windowStart(selLine, model.lines.length, graphRows)
    const shown = model.lines.slice(start, start + graphRows)
    for (const line of shown) {
      if (line.kind === 'link') {
        push(fit(graphSpans(line, false), columns))
        continue
      }
      if (line.kind === 'work') {
        push(workLine(input, line))
        continue
      }
      const i = model.index.get(line.hash) ?? -1
      const n = model.nodes[i]
      if (n === undefined) continue
      push(commitLine(input, line, n, i === input.selected), line.hash)
    }
    for (let i = shown.length; i < graphRows; i++) push([])
  }

  if (input.isDetailsOpen) {
    for (const line of details) push(line)
    for (let i = details.length; i < detailRows; i++) push([])
  }

  if (input.footer === 'keys') {
    push([])
    const search = input.search
    if (search !== null && search.isTyping) {
      const count = model.nodes.filter(n => isMatch(n, search.query)).length
      push(fit(searchFooter(search, count), columns))
    } else {
      push(fit(FOOTER, columns))
    }
  }

  return { lines: out, hashes, graphRows }
}

export function labelFor(s: Snapshot, hash: string): string | null {
  const here = s.refs.filter(r => r.hash === hash)
  const current = here.find(r => r.kind === 'local' && r.name === s.head.branch)
  return (
    current?.name ??
    here.find(r => r.kind === 'local')?.name ??
    here.find(r => r.kind === 'remote')?.name ??
    here.find(r => r.kind === 'tag')?.name ??
    null
  )
}

export type MiniInput = {
  snap: Snapshot
  model: Model
  columns: number
  rows: number
  /** lines scrolled from the window centred on HEAD; + is down */
  scroll: number
  /** When the session started, seconds; its commits are drawn `●`. */
  since: number | null
}

/**
 * The mini-map: a branch-and-status header, then the commits around HEAD as
 * graph, short hash and branch badges, no subjects. What it adds to that is
 * drawn in the node's glyph, never in more width or rows.
 */
export function buildMini(input: MiniInput): Frame {
  const { snap: s, model, columns, rows } = input
  const out: Line[] = []
  const hashes: (string | null)[] = []

  // A command stopped half-way takes the counts' place: it is what to see first.
  const alert = alertSpans(s, true)
  const right: Line = alert.length > 0 ? [{ t: ' ' }, ...alert] : []
  if (alert.length === 0) {
    if (s.status.staged > 0) right.push({ t: ` +${s.status.staged}`, c: 'success' })
    if (s.status.modified > 0) right.push({ t: ` ~${s.status.modified}`, c: 'warning' })
    if (s.status.untracked > 0) right.push({ t: ` ?${s.status.untracked}`, d: 1 })
    if (right.length === 0) right.push({ t: ' clean', d: 1 })
  }
  // The branch name gives way, so the right part always shows.
  const room = Math.max(1, columns - 2 - lineWidth(right) - 1)
  const head: Line = [
    { t: '⎇ ', c: 'claude' },
    { t: cut(branchName(s) ?? 'detached', room), c: 'claude', b: 1 },
  ]
  out.push(spread(head, right, columns))
  hashes.push(null)

  const graphRows = Math.max(1, rows - 1)
  const headIndex = s.head.hash === null ? 0 : (model.index.get(s.head.hash) ?? 0)
  const headLine = model.lineOf[headIndex] ?? 0
  const maxStart = Math.max(0, model.lines.length - graphRows)
  const start = Math.max(
    0,
    Math.min(maxStart, windowStart(headLine, model.lines.length, graphRows) + input.scroll),
  )
  for (const line of model.lines.slice(start, start + graphRows)) {
    if (line.kind !== 'commit') {
      out.push(fit(graphSpans(line, false), columns))
      hashes.push(null)
      continue
    }
    const isHead = line.hash === s.head.hash
    const node = model.nodes[model.index.get(line.hash) ?? -1]
    const glyph = node === undefined ? NODE : nodeGlyph(s, node, input.since)
    const graph = graphSpans(line, isHead, glyph)
    const hash: Span = isHead
      ? { t: line.hash.slice(0, 7), c: 'claude', b: 1 }
      : { t: line.hash.slice(0, 7), c: 'warning', d: 1 }
    const left: Line = [...graph, { t: ' ' }, hash]
    const room = columns - lineWidth(left)
    const badges = badgeSpans(badgesFor(s, line.hash, true), room, true)
    out.push(fit([...left, ...badges], columns))
    hashes.push(line.hash)
  }
  while (out.length < rows) {
    out.push([])
    hashes.push(null)
  }
  return { lines: out, hashes, graphRows }
}
