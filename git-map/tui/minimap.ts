// The mini-map: a small floating tmux pane at the bottom right of Claude
// Code's pane, showing the commits around HEAD with hashes and branches.
// It never keeps the keyboard; a click on it opens the big window.
//
//   minimap.ts --spawn --pane <claude pane> --cwd <dir>   place it (or move it)
//   minimap.ts --kill  --pane <claude pane>               remove it
//   minimap.ts --pane <claude pane> --cwd <dir>           the pane's own program
//   minimap.ts --block --pane <claude pane> --cwd <dir>   a tmux-workspace block:
//                                                         it stays where it is put

import type { Snapshot } from '../hooks/graph'
import { buildModel, loadSnapshot, loadStatus, sameStatus } from '../hooks/load'
import { buildMini } from '../hooks/view'
import type { Frame, Line } from '../hooks/view'
import { arg, nodeCommand, openPopup, run, sgr, signatureOf, tmux } from './common'

const WIDTH = 44
const HEIGHT = 9
/** Rows left free under the mini-map for Claude Code's prompt and footer. */
const BOTTOM = 5
const TAG = '@gitmap-mini'
const POLL_MS = 1500

const pane = arg('pane') ?? process.env.TMUX_PANE ?? ''
const cwd = arg('cwd') ?? process.cwd()
const isBlock = process.argv.includes('--block')

function minimapsOf(target: string): string[] {
  const list = tmux(['list-panes', '-t', target, '-F', `#{pane_id} #{${TAG}}`]) ?? ''
  return list
    .split('\n')
    .map(l => l.split(' '))
    .filter(([, owner]) => owner === target)
    .map(([id = '']) => id)
    .filter(id => id !== '')
}

function windowSize(target: string): [number, number] | null {
  const size = tmux(['display-message', '-p', '-t', target, '#{window_width} #{window_height}'])
  if (size === null) return null
  const [w = 0, h = 0] = size.split(' ').map(Number)
  return [w, h]
}

/** Places a fresh mini-map, then removes any older one (the caller's own included). */
function place(): void {
  const size = windowSize(pane)
  if (size === null) return
  const [w, h] = size
  if (w < WIDTH + 30 || h < HEIGHT + BOTTOM + 6) return
  const id = tmux([
    'new-pane',
    '-d',
    '-P',
    '-F',
    '#{pane_id}',
    '-t',
    pane,
    '-x',
    String(WIDTH),
    '-y',
    String(HEIGHT),
    '-X',
    String(w - WIDTH - 1),
    '-Y',
    String(h - HEIGHT - BOTTOM),
    '-c',
    cwd,
    '-S',
    'fg=colour111',
    '-R',
    'fg=colour60',
    nodeCommand('minimap.ts', ['--pane', pane, '--cwd', cwd]),
  ])
  if (id === null || id === '') return
  tmux(['set-option', '-p', '-t', id, TAG, pane])
  tmux(['select-pane', '-t', pane])
  for (const old of minimapsOf(pane)) if (old !== id) tmux(['kill-pane', '-t', old])
}

if (process.argv.includes('--kill')) {
  for (const id of minimapsOf(pane)) tmux(['kill-pane', '-t', id])
  process.exit(0)
}

if (process.argv.includes('--spawn')) {
  const repo = await run(['rev-parse', '--git-dir'], cwd)
  if (repo.exitCode === 0 && pane !== '') place()
  process.exit(0)
}

// ---- the pane's own program -----------------------------------------------

let snap: Snapshot | null = null
let message = 'Loading…'
let signature = ''
let scroll = 0
let frame: Frame | null = null
const startSize = isBlock ? null : windowSize(pane)

function draw(): void {
  const columns = process.stdout.columns ?? WIDTH
  const rows = process.stdout.rows ?? HEIGHT
  let lines: Line[]
  const s = snap
  if (s === null) {
    lines = [[{ t: message, d: 1 }]]
    frame = null
  } else {
    frame = buildMini({ snap: s, model: buildModel(s, 'all'), columns: columns - 1, rows, scroll })
    lines = frame.lines
  }
  const body = lines.slice(0, rows).map(l => ` ${sgr(l)}\x1b[K`)
  process.stdout.write(`\x1b[H${body.join('\r\n')}\x1b[J`)
}

async function reload(): Promise<void> {
  const res = await loadSnapshot(run, cwd)
  if ('error' in res) {
    snap = null
    message = res.error
  } else {
    snap = res.snap
    signature = signatureOf(res.snap)
  }
  draw()
}

/** Gives the keyboard back to Claude Code. */
function release(): void {
  tmux(['select-pane', '-t', pane])
}

function onInput(data: string): void {
  let rest = data
  while (rest.length > 0) {
    const mouse = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])/.exec(rest)
    if (mouse !== null) {
      const button = Number(mouse[1])
      if (mouse[4] === 'M') {
        if (button === 64) {
          scroll -= 1
          draw()
        } else if (button === 65) {
          scroll += 1
          draw()
        } else if (button === 0) {
          const hash = frame?.hashes[Number(mouse[3]) - 1] ?? undefined
          release()
          openPopup(pane, cwd, hash ?? undefined)
        }
      }
      rest = rest.slice(mouse[0].length)
      continue
    }
    if (rest[0] === 'r') {
      // Sent by the mod right after a git command of Claude's.
      void reload()
    } else {
      // A key that landed here by mistake: hand the keyboard back.
      release()
    }
    rest = rest.slice(1)
  }
}

process.stdout.write('\x1b[?25l\x1b[?1000h\x1b[?1006h\x1b[H\x1b[2J')
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
process.stdin.on('data', onInput)
process.stdout.on('resize', draw)

let tick = 0
setInterval(() => {
  tick++
  // Claude Code's pane is gone: so is the map. The window changed size:
  // move to the new corner (place() ends this pane).
  const size = windowSize(pane)
  if (size === null) process.exit(0)
  // A tmux workspace was bound after the map opened: git-map is its block now.
  if (!isBlock && (tmux(['show-options', '-gqv', '@ws-cli']) ?? '').trim() !== '') process.exit(0)
  if (startSize !== null && (size[0] !== startSize[0] || size[1] !== startSize[1])) {
    place()
    return
  }
  const s = snap
  if (s === null) {
    if (tick % 2 === 0) void reload()
    return
  }
  if (signatureOf(s) !== signature) {
    void reload()
  } else if (tick % 2 === 0) {
    void loadStatus(run, s.root).then(status => {
      if (status === null || snap !== s || sameStatus(status, s.status)) return
      snap = { ...s, status }
      draw()
    })
  }
}, POLL_MS)

draw()
void reload()
