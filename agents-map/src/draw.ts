// The graph in terminal cells: vertically for the docked panel (a level a row,
// parallel nodes side by side), horizontally for the floating one (a level a
// column, parallel nodes one under the other). Edges between neighbouring
// levels are drawn with box-drawing characters; an edge that skips levels is
// told after the node's title. Pure; colours are the terminal's own.

import type { Graph, Node, State } from './graph.ts'

export type Style = 'plain' | 'ok' | 'run' | 'ready' | 'wait' | 'cancel' | 'dim' | 'faint' | 'line' | 'bold' | 'label' | 'head' | 'accent' | 'key' | 'warn'

// The terminal's own 16 colours, so the panel takes the theme. Text that
// matters is in the foreground colour; secondary text is dim (half the
// foreground, readable on any background); only lines are the theme's grey.
const SGR: Record<Style, string> = {
  plain: '0',
  ok: '0;32',
  run: '0;1;33',
  ready: '0;1;36',
  wait: '0;2',
  cancel: '0;2;9',
  dim: '0;2',
  faint: '0;2',
  line: '0;90',
  bold: '0;1',
  /** A section: ЭТАПЫ, ЭТАП 06 · …. */
  label: '0;1;34',
  /** A layer's heading. */
  head: '0;1',
  accent: '0;1;34',
  key: '0;1;36',
  warn: '0;33',
}

type Cell = { ch: string; style: Style; sel: boolean }

/** What a click picks: a stage or a subtask of it, or a row of the list of works. */
export type Target = { stage: string; task?: string } | { work: number }

/** Cells `x` to `x + w` of row `y`, where a click picks `target`. */
export type Spot = { x: number; y: number; w: number; target: Target }

/** A grid of cells, each a character in a style; text past the edge is cut. */
export class Canvas {
  readonly width: number
  readonly rows: Cell[][]
  /** Where a click picks something, as the panel drew it. */
  readonly spots: Spot[] = []

  constructor(width: number, height = 0) {
    this.width = Math.max(0, width)
    this.rows = []
    for (let y = 0; y < height; y++) this.addRow()
  }

  get height(): number {
    return this.rows.length
  }

  addRow(): number {
    this.rows.push(Array.from({ length: this.width }, () => ({ ch: ' ', style: 'plain' as Style, sel: false })))
    return this.rows.length - 1
  }

  put(x: number, y: number, text: string, style: Style = 'plain'): void {
    if (y < 0) return
    while (y >= this.rows.length) this.addRow()
    const row = this.rows[y] ?? []
    let at = x
    for (const ch of text) {
      if (at >= this.width) break
      if (at >= 0) row[at] = { ch, style, sel: row[at]?.sel ?? false }
      at++
    }
  }

  /**
   * Marks the text in cells `x0` to `x1` of row `y` as selected: bold and
   * underlined, no background, so it reads in any theme. Trailing blanks stay
   * unmarked.
   */
  mark(y: number, x0: number, x1: number): void {
    const row = this.rows[y]
    if (row === undefined) return
    let end = Math.min(this.width, x1)
    while (end > x0 && row[end - 1]?.ch === ' ') end--
    for (let x = Math.max(0, x0); x < end; x++) {
      const cell = row[x]
      if (cell !== undefined) cell.sel = true
    }
  }

  /** Makes cells `x` to `x + w` of row `y` pick `target`, as far as they are on the canvas. */
  spot(x: number, y: number, w: number, target: Target): void {
    const x0 = Math.max(0, x)
    const x1 = Math.min(this.width, x + w)
    if (y >= 0 && x1 > x0) this.spots.push({ x: x0, y, w: x1 - x0, target })
  }

  /** What a click on cell `x` of row `y` picks. */
  spotAt(x: number, y: number): Target | undefined {
    return this.spots.find(s => s.y === y && x >= s.x && x < s.x + s.w)?.target
  }

  /** Copies `other` in at `x`, `y`, as much as fits. */
  blit(other: Canvas, x: number, y: number): void {
    other.rows.forEach((row, dy) => {
      while (y + dy >= this.rows.length) this.addRow()
      const to = this.rows[y + dy] ?? []
      row.forEach((cell, dx) => {
        if (x + dx >= 0 && x + dx < this.width) to[x + dx] = { ...cell }
      })
    })
  }

  /** The rows as text, with SGR colours when `color`. */
  lines(color: boolean): string[] {
    return this.rows.map(row => {
      if (!color) return row.map(c => c.ch).join('')
      let out = ''
      let last = ''
      for (const c of row) {
        const sgr = `${SGR[c.style]}${c.sel ? ';1;4' : ''}`
        if (sgr !== last) out += `\x1b[${sgr}m`
        last = sgr
        out += c.ch
      }
      return `${out}\x1b[0m`
    })
  }
}

/** Text cut to `max` characters, the last one an ellipsis when cut. */
export function cut(s: string, max: number): string {
  const chars = Array.from(s)
  if (max <= 0) return ''
  return chars.length <= max ? s : `${chars.slice(0, max - 1).join('')}…`
}

export const GLYPH: Record<State, string> = { done: '✓', in_progress: '●', ready: '◌', waiting: '○', cancelled: '✗' }

const GLYPH_STYLE: Record<State, Style> = { done: 'ok', in_progress: 'run', ready: 'ready', waiting: 'wait', cancelled: 'cancel' }

const TITLE_STYLE: Record<State, Style> = { done: 'plain', in_progress: 'bold', ready: 'bold', waiting: 'dim', cancelled: 'cancel' }

/** Where a node was drawn: its row, first cell and width. */
export type Place = { x: number; y: number; w: number }

export type Drawing = { canvas: Canvas; at: Map<string, Place> }

type Dirs = { up?: boolean; down?: boolean; left?: boolean; right?: boolean }

/** The box-drawing character that joins the given directions. */
function boxChar(d: Dirs): string {
  const key = `${d.up ? 'u' : ''}${d.down ? 'd' : ''}${d.left ? 'l' : ''}${d.right ? 'r' : ''}`
  const chars: Record<string, string> = {
    ud: '│',
    lr: '─',
    ur: '└',
    ul: '┘',
    dr: '┌',
    dl: '┐',
    udr: '├',
    udl: '┤',
    dlr: '┬',
    ulr: '┴',
    udlr: '┼',
    u: '╵',
    d: '╷',
    l: '─',
    r: '─',
  }
  return chars[key] ?? ' '
}

function layerName(n: number): string {
  return `слой ${n}`
}

export type VerticalOptions = {
  /** Shown at the right of a node alone on its row: a commit, say. */
  meta?: (n: Node) => string | undefined
  /** Leaves out the rows that are a single │. */
  compact?: boolean
}

/**
 * The graph a level a row, `width` wide. Parallel nodes share the row, each in
 * an equal slot; a row of edges joins neighbouring levels; a rule `┄ слой N`
 * opens each layer and stands for the edges into it.
 */
export function drawVertical(g: Graph, width: number, opts: VerticalOptions = {}): Drawing {
  const canvas = new Canvas(width)
  const at = new Map<string, Place>()
  const hasLayers = g.nodes.some(n => n.layer !== undefined)
  const levelOf = new Map(g.nodes.map(n => [n.id, n.level]))
  let prevX = new Map<string, number>()

  g.levels.forEach((level, li) => {
    const prev = g.levels[li - 1]
    const layer = level[0]?.layer
    const opensLayer = hasLayers && layer !== undefined && (prev === undefined || prev[0]?.layer !== layer)
    const slot = Math.max(1, Math.floor(width / level.length))
    const xs = new Map(level.map((n, i) => [n.id, i * slot]))

    if (opensLayer) {
      const y = canvas.addRow()
      canvas.put(0, y, '┄'.repeat(width), 'faint')
      canvas.put(1, y, ` ${layerName(layer)} `, 'dim')
    } else if (prev !== undefined) {
      const dirs = new Map<number, Dirs>()
      const dir = (x: number) => dirs.get(x) ?? (dirs.set(x, {}), dirs.get(x) ?? {})
      for (const n of level) {
        const cx = xs.get(n.id) ?? 0
        for (const p of n.parents) {
          const px = prevX.get(p)
          if (px === undefined || levelOf.get(p) !== n.level - 1) continue
          dir(px).up = true
          dir(cx).down = true
          if (px !== cx) {
            const [a, b] = px < cx ? [px, cx] : [cx, px]
            dir(a).right = true
            dir(b).left = true
            for (let x = a + 1; x < b; x++) {
              dir(x).left = true
              dir(x).right = true
            }
          }
        }
      }
      const straight = [...dirs.values()].every(d => !d.left && !d.right)
      if (dirs.size > 0 && !(opts.compact === true && straight)) {
        const y = canvas.addRow()
        for (const [x, d] of dirs) canvas.put(x, y, boxChar(d), 'line')
      }
    }

    const y = canvas.addRow()
    for (const n of level) {
      const x = xs.get(n.id) ?? 0
      const meta = level.length === 1 ? opts.meta?.(n) : undefined
      const room = (level.length === 1 ? width : slot - 1) - (meta === undefined ? 0 : meta.length + 2)
      const far = n.parents.filter(p => (levelOf.get(p) ?? 0) < n.level - 1 && !(opensLayer && levelOf.get(p) === n.level - 1))
      const head = `${GLYPH[n.state]} ${n.id} `
      const title = cut(`${n.title}${far.length === 0 ? '' : ` ← ${far.join(', ')}`}`, room - head.length)
      canvas.put(x, y, GLYPH[n.state], GLYPH_STYLE[n.state])
      canvas.put(x + 2, y, n.id, TITLE_STYLE[n.state])
      canvas.put(x + head.length, y, title, TITLE_STYLE[n.state])
      if (meta !== undefined) canvas.put(width - meta.length, y, meta, 'faint')
      at.set(n.id, { x, y, w: level.length === 1 ? width : slot })
    }
    prevX = xs
  })
  return { canvas, at }
}

/**
 * The graph a level a column: each node its glyph and id, parallel nodes one
 * under the other. Straight edges are ` ─▶ `; forks and joins take a bus,
 * ` ─┬─▶ `. With layers, a row above names each layer over its first column.
 */
export function drawHorizontal(g: Graph, opts: Pick<ListOptions, 'layerTitle'> = {}): Drawing {
  const hasLayers = g.nodes.some(n => n.layer !== undefined)
  const top = hasLayers ? 1 : 0
  const label = (n: Node) => `${GLYPH[n.state]} ${n.id}`
  const widths = g.levels.map(l => Math.max(...l.map(n => Array.from(label(n)).length)))
  const levelOf = new Map(g.nodes.map(n => [n.id, n.level]))
  const rowOf = new Map<string, number>()
  for (const l of g.levels) l.forEach((n, r) => rowOf.set(n.id, r))

  // The edges between each level and the next, and whether they need a bus.
  const edges = g.levels.map((l, li) =>
    (g.levels[li + 1] ?? []).flatMap(c => c.parents.filter(p => levelOf.get(p) === li).map(p => ({ from: rowOf.get(p) ?? 0, to: rowOf.get(c.id) ?? 0 }))),
  )
  const gap = (li: number) => ((edges[li] ?? []).every(e => e.from === e.to) ? 4 : 6)
  const xs: number[] = []
  let x = 0
  g.levels.forEach((_, li) => {
    xs.push(x)
    x += (widths[li] ?? 0) + gap(li)
  })
  const labelEnds = g.levels.map((l, li) => (xs[li] ?? 0) + (hasLayers ? layerName(l[0]?.layer ?? 0).length : 0))
  const width = Math.max(0, x - gap(g.levels.length - 1), ...labelEnds)
  const height = top + Math.max(0, ...g.levels.map(l => l.length))
  const canvas = new Canvas(width, height)
  const at = new Map<string, Place>()

  g.levels.forEach((level, li) => {
    const x0 = xs[li] ?? 0
    const layer = level[0]?.layer
    if (hasLayers && layer !== undefined && g.levels[li - 1]?.[0]?.layer !== layer) {
      // The heading spans the layer's columns, ┄ to its last one.
      let last = li
      while (g.levels[last + 1]?.[0]?.layer === layer) last++
      const end = (xs[last] ?? 0) + (widths[last] ?? 0)
      const text = cut(layerHeading(layer, opts.layerTitle?.(layer)), Math.max(layerName(layer).length, end - x0 - 1))
      canvas.put(x0, 0, text, 'head')
      canvas.put(x0 + Array.from(text).length + 1, 0, '┄'.repeat(Math.max(0, end - x0 - Array.from(text).length - 1)), 'faint')
    }
    level.forEach((n, r) => {
      canvas.put(x0, top + r, GLYPH[n.state], GLYPH_STYLE[n.state])
      canvas.put(x0 + 2, top + r, n.id, TITLE_STYLE[n.state])
      at.set(n.id, { x: x0, y: top + r, w: Array.from(label(n)).length })
    })

    const es = edges[li] ?? []
    if (es.length === 0) return
    const end = x0 + (widths[li] ?? 0)
    if (gap(li) === 4) {
      for (const e of es) {
        const w = Array.from(label(level[e.from] as Node)).length
        canvas.put(x0 + w, top + e.from, ` ${'─'.repeat(end - x0 - w + 1)}▶`, 'line')
      }
      return
    }
    const bus = end + 2
    const dirs = new Map<number, Dirs>()
    const dir = (r: number) => dirs.get(r) ?? (dirs.set(r, {}), dirs.get(r) ?? {})
    for (const e of es) {
      dir(e.from).left = true
      dir(e.to).right = true
      const [a, b] = e.from < e.to ? [e.from, e.to] : [e.to, e.from]
      if (a !== b) {
        dir(a).down = true
        dir(b).up = true
        for (let r = a + 1; r < b; r++) {
          dir(r).up = true
          dir(r).down = true
        }
      }
    }
    for (const [r, d] of dirs) {
      if (d.left) {
        const w = Array.from(label(level[r] as Node)).length
        canvas.put(x0 + w, top + r, ` ${'─'.repeat(bus - x0 - w - 1)}`, 'line')
      }
      canvas.put(bus, top + r, boxChar(d), 'line')
      if (d.right) canvas.put(bus + 1, top + r, '─▶', 'line')
    }
  })
  return { canvas, at }
}

/** A layer as its header tells it: done of all, and a glyph for the whole. */
function layerSummary(nodes: readonly Node[]): { glyph: string; style: Style; count: string } {
  const done = nodes.filter(n => n.state === 'done' || n.state === 'cancelled').length
  const count = `${done}/${nodes.length}`
  if (done === nodes.length) return { glyph: GLYPH.done, style: GLYPH_STYLE.done, count }
  if (nodes.some(n => n.state === 'in_progress' || n.state === 'done')) return { glyph: GLYPH.in_progress, style: GLYPH_STYLE.in_progress, count }
  if (nodes.some(n => n.state === 'ready')) return { glyph: GLYPH.ready, style: GLYPH_STYLE.ready, count }
  return { glyph: GLYPH.waiting, style: GLYPH_STYLE.waiting, count }
}

function layerHeading(n: number, title: string | undefined): string {
  return `СЛОЙ ${n}${title === undefined || title === '' ? '' : ` · ${title}`}`
}

export type ListOptions = Pick<VerticalOptions, 'meta'> & {
  /** What the plan calls a layer. */
  layerTitle?: (n: number) => string | undefined
}

/**
 * The graph a node a row, for titles that need the width: levels in order,
 * parallel nodes bracketed `┌ ├ └`, the commit of a node at the right. Each
 * layer opens with its heading (its number, title, done of all) and its nodes
 * hang under it on a guide `│`; a blank row parts the layers. An edge that
 * skips levels is told after the title; the others follow from the order.
 */
export function drawList(g: Graph, width: number, opts: ListOptions = {}): Drawing {
  const canvas = new Canvas(width)
  const at = new Map<string, Place>()
  const hasLayers = g.nodes.some(n => n.layer !== undefined)
  const levelOf = new Map(g.nodes.map(n => [n.id, n.level]))
  const idWidth = Math.max(0, ...g.nodes.map(n => n.id.length))
  const guide = hasLayers ? 2 : 0
  g.levels.forEach((level, li) => {
    const layer = level[0]?.layer
    if (hasLayers && layer !== undefined && g.levels[li - 1]?.[0]?.layer !== layer) {
      if (li > 0) canvas.addRow()
      const y = canvas.addRow()
      const sum = layerSummary(g.nodes.filter(n => n.layer === layer))
      const right = `${sum.glyph} ${sum.count}`
      canvas.put(0, y, cut(layerHeading(layer, opts.layerTitle?.(layer)), width - right.length - 1), 'head')
      canvas.put(width - right.length, y, sum.glyph, sum.style)
      canvas.put(width - sum.count.length, y, sum.count, 'dim')
    }
    level.forEach((n, i) => {
      const y = canvas.addRow()
      if (hasLayers) canvas.put(0, y, '│', 'line')
      const bracket = level.length === 1 ? '' : i === 0 ? '┌ ' : i === level.length - 1 ? '└ ' : '├ '
      const x = guide + bracket.length
      const meta = opts.meta?.(n)
      const far = n.parents.filter(p => (levelOf.get(p) ?? 0) < n.level - 1)
      const head = `${GLYPH[n.state]} ${n.id.padEnd(idWidth)} `
      const room = width - x - head.length - (meta === undefined ? 0 : meta.length + 2)
      if (bracket !== '') canvas.put(guide, y, bracket, 'line')
      canvas.put(x, y, GLYPH[n.state], GLYPH_STYLE[n.state])
      canvas.put(x + 2, y, n.id, TITLE_STYLE[n.state])
      canvas.put(x + head.length, y, cut(`${n.title}${far.length === 0 ? '' : ` ← ${far.join(', ')}`}`, room), TITLE_STYLE[n.state])
      if (meta !== undefined) canvas.put(width - meta.length, y, meta, 'faint')
      at.set(n.id, { x, y, w: width - x - (meta === undefined ? 0 : meta.length + 1) })
    })
  })
  return { canvas, at }
}
