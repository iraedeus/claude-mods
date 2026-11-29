// The floating window: a full-screen TUI that /gitmap opens in a tmux popup
// over Claude Code. It draws the same frames as the pane, reads keys and the
// mouse itself, and types a picked hash or branch into Claude's pane.
//
//   node --experimental-strip-types --import ./loader.mjs gitmap.ts \
//     --cwd <repo> [--pane <tmux pane id>]

import { execFileSync } from 'node:child_process'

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
import { buildFrame, labelFor } from '../hooks/view'
import type { Details, Frame, Line, Model } from '../hooks/view'
import { arg, nodeFs, readText, run, serial, sgr } from './common'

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
let signature = ''
let frame: Frame | null = null
let model: { snap: Snapshot; zoom: Zoom; model: Model } | null = null
const details = new Map<string, Details | 'loading' | 'error'>()

function modelOf(s: Snapshot): Model {
  if (model === null || model.snap !== s || model.zoom !== zoom) {
    model = { snap: s, zoom, model: buildModel(s, zoom) }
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

async function ensureDetails(hash: string): Promise<void> {
  const s = snap
  if (s === null || details.has(hash)) return
  details.set(hash, 'loading')
  draw()
  try {
    details.set(hash, await loadDetails(run, s.root, hash))
  } catch {
    details.set(hash, 'error')
  }
  draw()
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
    })
    lines = frame.lines
  }
  const body = lines.slice(0, rows).map(l => ` ${sgr(l)}\x1b[K`)
  process.stdout.write(`\x1b[H${body.join('\r\n')}\x1b[J`)
}

// ---- actions --------------------------------------------------------------

function close(): never {
  process.stdout.write('\x1b[?1000l\x1b[?1006l\x1b[?25h\x1b[?1049l')
  process.exit(0)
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

function act(action: string): void {
  if (action === 'close') close()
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
    case 'hash':
      if (selHash !== null) insert(selHash.slice(0, 7))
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
  i: 'hash',
  b: 'name',
  r: 'refresh',
  q: 'close',
  '\x03': 'close',
  '?': 'help',
  h: 'help',
}

function onInput(data: string): void {
  if (data === '\x1b') return act('close')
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
    const action = KEYS[ch]
    if (action !== undefined) act(action)
    rest = rest.slice(1)
  }
}

// ---- main -----------------------------------------------------------------

process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h\x1b[H\x1b[2J')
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
