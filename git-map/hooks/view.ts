// Pure drawing of one frame: header, the window of graph lines, details,
// help and footer, as lines of styled spans sized to the window exactly.

import { HEAD_NODE, isDirty, NODE, windowStart } from './graph'
import type { GraphLine, Node, Operation, Ref, Snapshot, Zoom } from './graph'

/** A run of text with one style; short keys keep `Client` props small. */
export type Span = { t: string; c?: string; b?: 1; d?: 1; i?: 1 }
export type Line = Span[]

export type Details = {
  hash: string
  author: string
  date: string
  relative: string
  subject: string
  body: string
  stat: string
  /** From the shortstat; all 0 for a merge or an empty commit. */
  files: number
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
  ['t  Tab', 'next branch'],
  ['⏎  o', 'commit details'],
  ['z', 'all commits ⇄ branches only'],
  ['i', 'insert the hash into the prompt'],
  ['b', 'insert the branch name into the prompt'],
  ['r', 'refresh'],
  ['q  Esc', 'close (/gitmap toggles)'],
  ['?  h', 'this help'],
  ['mouse', 'click selects, click again for details, wheel scrolls'],
]

const DETAILS_ROWS = 5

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

function graphSpans(line: GraphLine, isSelected: boolean): Line {
  const spans: Line = []
  for (const g of line.glyphs) {
    const c = g.lane < 0 ? undefined : PALETTE[g.lane % PALETTE.length]
    const isNode = g.ch === NODE || g.ch === HEAD_NODE
    const last = spans[spans.length - 1]
    if (!isNode && last !== undefined && last.c === c && last.b === undefined) {
      last.t += g.ch
    } else {
      const span: Span = { t: g.ch }
      if (c !== undefined) span.c = c
      if (isNode && (isSelected || g.ch === HEAD_NODE)) span.b = 1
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

type Badge = { ref: Ref | null; label: string; color: string; isBold: boolean; extra: string }

function badgesFor(s: Snapshot, hash: string): Badge[] {
  const here = s.refs.filter(r => r.hash === hash)
  const locals = here.filter(r => r.kind === 'local')
  const isHead = s.head.hash === hash
  const dirty = isHead && isDirty(s.status) ? '*' : ''
  const badges: Badge[] = []
  if (isHead && s.head.branch === null) {
    badges.push({ ref: null, label: 'HEAD', color: 'claude', isBold: true, extra: dirty })
  }
  const ordered = [...locals].sort((a, b) =>
    a.name === s.head.branch ? -1 : b.name === s.head.branch ? 1 : a.name.localeCompare(b.name),
  )
  for (const r of ordered) {
    const isCurrent = isHead && r.name === s.head.branch
    const track = `${r.ahead > 0 ? `↑${r.ahead}` : ''}${r.behind > 0 ? `↓${r.behind}` : ''}`
    badges.push({
      ref: r,
      label: r.name,
      color: isCurrent ? 'claude' : 'success',
      isBold: isCurrent,
      extra: `${isCurrent ? dirty : ''}${track === '' ? '' : ` ${track}`}`,
    })
  }
  for (const r of here) {
    if (r.kind !== 'remote') continue
    if (locals.some(l => `origin/${l.name}` === r.name)) continue
    badges.push({ ref: r, label: r.name, color: 'error', isBold: false, extra: '' })
  }
  return badges
}

/** `owner/name` → `name`, `origin/owner/name` → `origin/name`: room is short in the mini-map. */
function shortName(name: string, isRemote: boolean): string {
  const tail = name.slice(name.lastIndexOf('/') + 1)
  return isRemote ? `origin/${tail}` : tail
}

function badgeSpans(badges: readonly Badge[], budget: number, isShort = false): Line {
  if (badges.length === 0 || budget < 6) return []
  const fixed = badges.reduce((sum, b) => sum + 3 + width(b.extra), 0)
  const fullNames = badges.reduce(
    (sum, b) => sum + width(isShort ? shortName(b.label, b.ref?.kind === 'remote') : b.label),
    0,
  )
  const perName =
    fixed + fullNames <= budget
      ? Infinity
      : Math.max(4, Math.floor((budget - fixed) / badges.length))
  const spans: Line = []
  for (const b of badges) {
    spans.push({ t: ' [', c: b.color, d: 1 })
    const label = isShort ? shortName(b.label, b.ref?.kind === 'remote') : b.label
    spans.push(...nameSpans(label, perName, b.color, b.isBold))
    spans.push({ t: ']', c: b.color, d: 1 })
    if (b.extra !== '') spans.push({ t: b.extra, c: 'warning' })
  }
  return fit(spans, budget)
}

/** `3 files  +914 −21  ■■■■■■■■■□`: the change size, green for added, red for removed. */
export function statSpans(d: Details): Line {
  if (d.files === 0) return [{ t: 'no file changes (merge or empty commit)', d: 1 }]
  const spans: Line = [
    { t: `${d.files} file${d.files === 1 ? '' : 's'}` },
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
  return spans
}

function commitLine(
  input: FrameInput,
  line: GraphLine & { kind: 'commit' },
  node: Node,
  isSelected: boolean,
): Line {
  const graph = graphSpans(line, isSelected)
  const gw = lineWidth(graph)
  const hash = line.hash.slice(0, 7)
  const leftWidth = gw + 1 + width(hash) + 1
  const rest = Math.max(0, input.columns - leftWidth)
  const badges = badgeSpans(badgesFor(input.snap, line.hash), Math.floor(rest * 0.55))
  const bw = lineWidth(badges)
  const hidden = node.hidden > 0 ? ` (+${node.hidden})` : ''
  const subjectRoom = Math.max(0, rest - bw - width(hidden) - 1)
  const subject = cut(node.subject, subjectRoom)
  const pad = Math.max(0, rest - width(subject) - width(hidden) - bw)

  const body: Line = [
    { t: ' ' },
    { t: hash, c: 'warning', d: 1 },
    { t: ' ' },
    { t: subject },
  ]
  if (hidden !== '') body.push({ t: hidden, d: 1 })
  body.push({ t: ' '.repeat(pad) })
  if (isSelected) for (const s of body) s.i = 1
  return fit([...graph, ...body, ...badges], input.columns)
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

function header(input: FrameInput): Line {
  const s = input.snap
  const left: Line = [
    { t: s.root.split('/').pop() ?? s.root, b: 1 },
    { t: '  ' },
    { t: branchName(s) ?? 'detached HEAD', c: 'claude' },
  ]
  const alert = alertSpans(s, false)
  if (alert.length > 0) left.push({ t: '  ' }, ...alert)
  if (isDirty(s.status)) {
    if (s.status.staged > 0) left.push({ t: `  +${s.status.staged}`, c: 'success' })
    if (s.status.modified > 0) left.push({ t: `  ~${s.status.modified}`, c: 'warning' })
    if (s.status.untracked > 0) left.push({ t: `  ?${s.status.untracked}`, d: 1 })
  }
  const zoom = input.zoom === 'all' ? 'all commits' : 'branches only'
  const count = s.isTruncated ? `last ${input.logLimit}` : `${input.model.nodes.length}`
  const right: Line = [{ t: `${zoom} · ${count}`, d: 1 }]
  return spread(left, right, input.columns)
}

function detailLines(input: FrameInput, hash: string): Line[] {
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
  { t: 'z', c: 'suggestion' },
  { t: ' zoom  ', d: 1 },
  { t: 'i/b', c: 'suggestion' },
  { t: ' → prompt  ', d: 1 },
  { t: '?', c: 'suggestion' },
  { t: ' keys  ', d: 1 },
  { t: 'q', c: 'suggestion' },
  { t: ' close', d: 1 },
]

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
  const details = input.isDetailsOpen && selHash !== null ? detailLines(input, selHash) : []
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
    push(fit(FOOTER, columns))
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
}

/**
 * The mini-map: a branch-and-status header, then the commits around HEAD as
 * graph, short hash and branch badges, no subjects.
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
    if (line.kind === 'link') {
      out.push(fit(graphSpans(line, false), columns))
      hashes.push(null)
      continue
    }
    const isHead = line.hash === s.head.hash
    const graph = graphSpans(line, isHead)
    const hash: Span = isHead
      ? { t: line.hash.slice(0, 7), c: 'claude', b: 1 }
      : { t: line.hash.slice(0, 7), c: 'warning', d: 1 }
    const left: Line = [...graph, { t: ' ' }, hash]
    const room = columns - lineWidth(left)
    const badges = badgeSpans(badgesFor(s, line.hash), room, true)
    out.push(fit([...left, ...badges], columns))
    hashes.push(line.hash)
  }
  while (out.length < rows) {
    out.push([])
    hashes.push(null)
  }
  return { lines: out, hashes, graphRows }
}
