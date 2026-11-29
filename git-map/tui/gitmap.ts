// The floating window: a full-screen TUI that /gitmap opens in a tmux popup
// over Claude Code. It draws the same frames as the pane, reads keys and the
// mouse itself, and types a picked hash or branch into Claude's pane.
//
//   node --experimental-strip-types --import ./loader.mjs gitmap.ts \
//     --cwd <repo> [--pane <tmux pane id>]

import { execFileSync, spawnSync } from 'node:child_process'

import { nearestVisible } from '../hooks/graph'
import type { Snapshot, Zoom } from '../hooks/graph'
import {
  buildModel,
  loadDetails,
  loadSnapshot,
  loadStatus,
  LOG_LIMIT,
  sameStatus,
  selectedIndex,
  signatureOf,
} from '../hooks/load'
import { buildFrame, filesText, findMatch, labelFor, rangeText } from '../hooks/view'
import type { Details, Frame, Line, Model, Search } from '../hooks/view'
import { arg, nodeFs, readText, run, serial, sessionSince, sgr } from './common'

const POLL_MS = 1500

const cwd = arg('cwd') ?? process.cwd()
const pane = arg('pane')

// ---- state ----------------------------------------------------------------

let snap: Snapshot | null = null
let error: string | null = null
let zoom: Zoom = 'all'
let selected: string | null = arg('select') ?? null
let isDetailsOpen = false
let isHelpOpen = false
let search: Search | null = null
/** The node the search started from: typing finds the first match from there. */
let searchFrom = 0
let mark: string | null = null
const since = sessionSince(pane)
let signature = ''
let frame: Frame | null = null
let model: { snap: Snapshot; zoom: Zoom; model: Model } | null = null
const details = new Map<string, Details | 'loading' | 'error'>()

function modelOf(s: Snapshot): Model {
  if (model === null || model.snap !== s || model.zoom !== zoom) {
    model = { snap: s, zoom, model: buildModel(s, zoom, true) }
  }
  return model.model
}

const reload = serial(async () => {
  // Read before the load: a commit that lands while git runs changes the
  // files after this, and the next poll loads again. Read after, it would be
  // taken for what the load saw, and the graph would miss it.
  const before = snap
  const stamp = before === null ? '' : await signatureOf(before, nodeFs)
  const res = await loadSnapshot(run, readText, cwd)
  if ('error' in res) {
    snap = null
    error = res.error
  } else {
    snap = res.snap
    error = null
    signature = stamp
    // The selection at HEAD follows it to a new commit; one picked elsewhere stays.
    if (selected === null || selected === before?.head.hash) selected = res.snap.head.hash
  }
  draw()
})

async function ensureDetails(hash: string): Promise<Details | null> {
  const s = snap
  const known = details.get(hash)
  if (s === null) return null
  if (known !== undefined && known !== 'loading') return known === 'error' ? null : known
  if (known === 'loading') return null
  details.set(hash, 'loading')
  draw()
  let got: Details | null = null
  try {
    got = await loadDetails(run, s.root, hash)
    details.set(hash, got)
  } catch {
    details.set(hash, 'error')
  }
  draw()
  return got
}

// ---- drawing --------------------------------------------------------------

function draw(): void {
  const columns = process.stdout.columns ?? 80
  const rows = process.stdout.rows ?? 24
  const s = snap
  let lines: Line[]
  if (s === null) {
    lines = [[{ t: error ?? 'Loading…', d: 1 }]]
    frame = null
  } else {
    const m = modelOf(s)
    const sel = selectedIndex(m, s, selected)
    const selHash = m.nodes[sel]?.hash
    frame = buildFrame({
      snap: s,
      model: m,
      selected: sel,
      zoom,
      isDetailsOpen,
      isHelpOpen,
      details: selHash === undefined ? undefined : details.get(selHash),
      columns: Math.max(20, columns - 2),
      rows,
      logLimit: LOG_LIMIT,
      footer: 'keys',
      since,
      search,
      mark,
    })
    lines = frame.lines
  }
  const body = lines.slice(0, rows).map(l => ` ${sgr(l)}\x1b[K`)
  process.stdout.write(`\x1b[H${body.join('\r\n')}\x1b[J`)
}

// ---- actions --------------------------------------------------------------

const ENTER = '\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h\x1b[H\x1b[2J'
const LEAVE = '\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l'

function close(): never {
  process.stdout.write(LEAVE)
  process.exit(0)
}

/** Shows the commit whole in git's pager, as `git show` does in a terminal; back here on quit. */
function showDiff(root: string, hash: string): void {
  process.stdout.write(LEAVE)
  process.stdin.setRawMode?.(false)
  process.stdin.pause()
  // git sets LESS=FRX when it is unset: F would quit at once on a short commit.
  const env = { ...process.env, LESS: process.env.LESS ?? 'RX' }
  spawnSync('git', ['show', '--stat', '--patch', '--diff-merges=first-parent', hash], {
    cwd: root,
    stdio: 'inherit',
    env,
  })
  process.stdin.setRawMode?.(true)
  process.stdin.resume()
  process.stdout.write(ENTER)
  draw()
}

function insert(text: string): void {
  if (pane !== undefined) {
    try {
      execFileSync('tmux', ['send-keys', '-t', pane, '-l', '--', `${text} `])
    } catch {
      // The pane is gone: nothing to type into.
    }
  }
  close()
}

/** A key typed into the search: the query grows or shrinks, and the first match is selected. */
function typeSearch(ch: string): void {
  if (search === null) return
  if (ch === '\r' || ch === '\n') {
    search = search.query.trim() === '' ? null : { ...search, isTyping: false }
    draw()
    return
  }
  const query = ch === '\x7f' || ch === '\b' ? search.query.slice(0, -1) : `${search.query}${ch}`
  search = { query, isTyping: true }
  const s = snap
  if (s !== null) {
    const m = modelOf(s)
    const hit = findMatch(m.nodes, query, searchFrom, 1, true)
    if (hit !== null) selected = m.nodes[hit]?.hash ?? selected
  }
  draw()
}

function act(action: string): void {
  if (action === 'close') close()
  if (action === 'escape' || action === 'clear') {
    if (action === 'escape' && search === null && mark === null) close()
    search = null
    mark = null
    draw()
    return
  }
  if (action === 'refresh') {
    details.clear()
    void reload()
    return
  }
  if (action === 'help') {
    isHelpOpen = !isHelpOpen
    draw()
    return
  }
  const s = snap
  if (s === null) return
  const m = modelOf(s)
  if (m.nodes.length === 0) return
  const sel = selectedIndex(m, s, selected)
  const selHash = m.nodes[sel]?.hash ?? null
  const half = Math.max(1, Math.floor((frame?.graphRows ?? 20) / 2))

  const select = (index: number) => {
    const clamped = Math.max(0, Math.min(m.nodes.length - 1, index))
    selected = m.nodes[clamped]?.hash ?? selected
    isHelpOpen = false
    draw()
    if (isDetailsOpen && selected !== null) void ensureDetails(selected)
  }

  switch (action) {
    case 'down':
      return select(sel + 1)
    case 'up':
      return select(sel - 1)
    case 'pgdn':
      return select(sel + half)
    case 'pgup':
      return select(sel - half)
    case 'bottom':
      return select(m.nodes.length - 1)
    case 'head': {
      const head = s.head.hash
      const near = head === null ? null : nearestVisible(head, s.commits, m.nodes)
      return select(near === null ? 0 : (m.index.get(near) ?? 0))
    }
    case 'parent': {
      const parent = m.nodes[sel]?.parents[0]
      return parent === undefined ? undefined : select(m.index.get(parent) ?? sel)
    }
    case 'branch': {
      for (let step = 1; step <= m.nodes.length; step++) {
        const i = (sel + step) % m.nodes.length
        const hash = m.nodes[i]?.hash
        if (hash !== undefined && s.refs.some(r => r.hash === hash)) return select(i)
      }
      return
    }
    case 'zoom': {
      zoom = zoom === 'all' ? 'compact' : 'all'
      const next = modelOf(s)
      selected = (selHash === null ? null : nearestVisible(selHash, s.commits, next.nodes)) ?? selHash
      draw()
      return
    }
    case 'details': {
      isDetailsOpen = !isDetailsOpen
      isHelpOpen = false
      draw()
      if (isDetailsOpen && selHash !== null) void ensureDetails(selHash)
      return
    }
    case 'search':
      search = { query: '', isTyping: true }
      searchFrom = sel
      isHelpOpen = false
      draw()
      return
    case 'next':
    case 'prev': {
      if (search === null) return
      const hit = findMatch(m.nodes, search.query, sel, action === 'next' ? 1 : -1)
      return hit === null ? undefined : select(hit)
    }
    case 'mark':
      mark = mark === selHash ? null : selHash
      draw()
      return
    case 'diff':
      if (selHash !== null) showDiff(s.root, selHash)
      return
    case 'files':
      if (selHash === null) return
      void ensureDetails(selHash).then(d => {
        if (d !== null && d.files.length > 0) insert(filesText(d))
      })
      return
    case 'hash':
      if (selHash === null) return
      insert(mark !== null && mark !== selHash ? rangeText(s, mark, selHash) : selHash.slice(0, 7))
      return
    case 'name':
      if (selHash !== null) insert(labelFor(s, selHash) ?? selHash.slice(0, 7))
      return
  }
}

function click(y: number): void {
  const hash = frame?.hashes[y]
  if (hash === undefined || hash === null) return
  if (hash === selected) {
    act('details')
    return
  }
  selected = hash
  isHelpOpen = false
  draw()
  if (isDetailsOpen) void ensureDetails(hash)
}

// ---- input ----------------------------------------------------------------

const SEQUENCES: [string, string][] = [
  ['\x1b[A', 'up'],
  ['\x1bOA', 'up'],
  ['\x1b[B', 'down'],
  ['\x1bOB', 'down'],
  ['\x1b[5~', 'pgup'],
  ['\x1b[6~', 'pgdn'],
  ['\x1b[H', 'head'],
  ['\x1bOH', 'head'],
  ['\x1b[1~', 'head'],
  ['\x1b[F', 'bottom'],
  ['\x1bOF', 'bottom'],
  ['\x1b[4~', 'bottom'],
  ['\x1b[Z', 'branch'],
]

const KEYS: Record<string, string> = {
  k: 'up',
  j: 'down',
  u: 'pgup',
  d: 'pgdn',
  ' ': 'pgdn',
  g: 'head',
  G: 'bottom',
  p: 'parent',
  t: 'branch',
  '\t': 'branch',
  '\r': 'details',
  '\n': 'details',
  o: 'details',
  z: 'zoom',
  '/': 'search',
  s: 'search',
  n: 'next',
  N: 'prev',
  v: 'mark',
  D: 'diff',
  f: 'files',
  i: 'hash',
  b: 'name',
  r: 'refresh',
  q: 'close',
  x: 'clear',
  '\x03': 'close',
  '?': 'help',
  h: 'help',
}

function onInput(data: string): void {
  if (data === '\x1b') {
    if (search?.isTyping === true) {
      search = null
      draw()
      return
    }
    return act('escape')
  }
  let rest = data
  while (rest.length > 0) {
    const mouse = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(rest)
    if (mouse !== null) {
      const button = Number(mouse[1])
      const y = Number(mouse[3]) - 1
      if (mouse[4] === 'M') {
        if (button === 0) click(y)
        else if (button === 64) act('up')
        else if (button === 65) act('down')
      }
      rest = rest.slice(mouse[0].length)
      continue
    }
    const seq = SEQUENCES.find(([s]) => rest.startsWith(s))
    if (seq !== undefined) {
      act(seq[1])
      rest = rest.slice(seq[0].length)
      continue
    }
    if (rest.startsWith('\x1b')) {
      // An unknown sequence: drop it whole.
      const end = rest.slice(1).search(/[A-Za-z~]/)
      rest = end < 0 ? '' : rest.slice(end + 2)
      continue
    }
    const ch = rest[0] ?? ''
    rest = rest.slice(1)
    // While a search is typed, text goes to it; arrows and the mouse still move.
    if (search?.isTyping === true && (ch >= ' ' || ch === '\b' || ch === '\r' || ch === '\n')) {
      typeSearch(ch)
      continue
    }
    const action = KEYS[ch]
    if (action !== undefined) act(action)
  }
}

// ---- main -----------------------------------------------------------------

process.stdout.write(ENTER)
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', onInput)
process.stdout.on('resize', draw)
process.on('SIGTERM', close)
process.on('SIGHUP', close)

let tick = 0
let isPolling = false
setInterval(() => {
  if (isPolling) return
  isPolling = true
  void poll()
    .catch(() => undefined)
    .finally(() => {
      isPolling = false
    })
}, POLL_MS)

async function poll(): Promise<void> {
  const s = snap
  tick++
  if (s === null) {
    if (tick % 2 === 0) await reload()
    return
  }
  if ((await signatureOf(s, nodeFs)) !== signature) {
    await reload()
  } else if (tick % 2 === 0) {
    const status = await loadStatus(run, s.root)
    if (status === null || snap !== s || sameStatus(status, s.status)) return
    snap = { ...s, status }
    draw()
  }
}

draw()
void reload()
