// What the agents-map block shows: the docked panel (stages and the subtasks
// of one stage, a level a row) and the floating window (both a level a
// column), the cursor on a node, and the list of works to pick from. Pure:
// the block hands it the works and the cursor, and writes the lines.

import { currentNode, currentStage } from './current.ts'
import { Canvas, cut, drawHorizontal, drawList, drawVertical } from './draw.ts'
import type { Drawing, Style, Target } from './draw.ts'
import { graph } from './graph.ts'
import type { Graph, Item, Node } from './graph.ts'
import type { Stage, Work } from './works.ts'

/** The node the cursor is on: a stage, or a subtask of it. */
export type Cursor = { stage: string; task?: string }

export type View = {
  works: readonly Work[]
  work?: Work
  /** The work was pinned by hand. */
  pinned: boolean
  cursor?: Cursor
  /** Shown instead of what the cursor is on, once. */
  message?: string
}

/** A stage's short name: its folder without the number, else its title. */
export function stageName(s: Stage): string {
  return s.name?.replace(/^\d+-/, '') || s.title
}

export function stageGraph(work: Work): Graph {
  return graph(work.stages.map<Item>(s => ({ id: s.id, title: stageName(s), status: s.status, deps: s.deps })))
}

export function taskGraph(stage: Stage): Graph {
  const layerOf = new Map(stage.layers.flatMap(l => l.ids.map(id => [id, l.n] as const)))
  return graph(
    stage.subtasks.map<Item>(t => {
      const layer = layerOf.get(t.id)
      return { id: t.id, title: t.title, status: t.status, deps: t.deps, ...(layer === undefined ? {} : { layer }) }
    }),
  )
}

/** What the stage's plan calls each layer. */
function layerTitleOf(stage: Stage): (n: number) => string | undefined {
  return n => stage.layers.find(l => l.n === n)?.title
}

/** Nodes in the order they are drawn: by level, then side by side. */
function drawn(g: Graph): Node[] {
  return g.levels.flat()
}

/** A work of one plan and no stages of its own shows no stage graph. */
function isSmall(work: Work): boolean {
  return work.stages.length === 1 && work.stages[0]?.id === ''
}

export function defaultCursor(work: Work): Cursor | undefined {
  const stage = currentStage(work)
  if (stage === undefined) return undefined
  const task = currentNode(drawn(taskGraph(stage)))
  return task === undefined ? { stage: stage.id } : { stage: stage.id, task: task.id }
}

/** The stage the cursor shows the subtasks of. */
export function shownStage(work: Work, cursor: Cursor | undefined): Stage | undefined {
  return work.stages.find(s => s.id === cursor?.stage) ?? currentStage(work)
}

/**
 * The cursor `delta` nodes on in the docked panel, within the graph it is in:
 * on a stage, the stages (the subtasks below follow it); on a subtask, the
 * subtasks of its stage.
 */
export function moveCursor(work: Work, cursor: Cursor | undefined, delta: number): Cursor | undefined {
  const at = cursor ?? defaultCursor(work)
  if (at?.task === undefined) {
    const order = drawn(stageGraph(work))
    const i = order.findIndex(n => n.id === at?.stage)
    const id = order[Math.max(0, Math.min(order.length - 1, (i < 0 ? 0 : i) + delta))]?.id
    return id === undefined ? at : { stage: id }
  }
  return moveTask(work, at, delta)
}

/** From a stage into its subtasks, at its current one; a stage with none keeps the cursor. */
export function enterTasks(work: Work, cursor: Cursor | undefined): Cursor | undefined {
  const at = cursor ?? defaultCursor(work)
  const stage = shownStage(work, at)
  if (stage === undefined || at?.task !== undefined) return at
  const task = currentNode(drawn(taskGraph(stage)))
  return task === undefined ? at : { stage: stage.id, task: task.id }
}

/** From a subtask back to its stage; a work of one plan has no stages to go back to. */
export function leaveTasks(work: Work, cursor: Cursor | undefined): Cursor | undefined {
  const at = cursor ?? defaultCursor(work)
  return at === undefined || isSmall(work) ? at : { stage: at.stage }
}

const WORD: Record<Node['state'], string> = { done: 'принято', in_progress: 'в работе', ready: 'можно начинать', waiting: 'ждёт', cancelled: 'отменено' }

/** One line about the node: its id, title and state, what it waits for, its commit. */
export function describe(g: Graph, id: string): string {
  const n = g.nodes.find(x => x.id === id)
  if (n === undefined) return ''
  const states = new Map(g.nodes.map(x => [x.id, x.state]))
  const waits = n.deps.filter(d => states.get(d) !== 'done' && states.get(d) !== 'cancelled')
  const commit = n.status.commit === undefined ? '' : ` ${n.status.commit}${n.status.missing === true ? ' (нет в git)' : ''}`
  return `${n.id} ${n.title} · ${WORD[n.state]}${n.state === 'waiting' && waits.length > 0 ? ` ${waits.join(', ')}` : ''}${n.state === 'done' ? commit : ''}`
}

function counted(g: Graph): string {
  return `${g.nodes.filter(n => n.state === 'done').length} из ${g.nodes.length} приняты`
}

function row(c: Canvas, y: number, left: string, leftStyle: Style, right = '', rightStyle: Style = 'dim'): void {
  c.put(0, y, cut(left, c.width - (right === '' ? 0 : right.length + 1)), leftStyle)
  if (right !== '') c.put(c.width - right.length, y, right, rightStyle)
}

/** A row of keys: each part `key what`, the key in the key colour, the rest dim. */
function keysRow(c: Canvas, y: number, text: string): void {
  let x = 0
  for (const part of text.split('  ')) {
    const [key = '', ...rest] = part.split(' ')
    c.put(x, y, key, 'key')
    if (rest.length > 0) c.put(x + Array.from(key).length + 1, y, rest.join(' '), 'dim')
    x += Array.from(part).length + 2
  }
}

function rule(c: Canvas, y: number): void {
  c.put(0, y, '─'.repeat(c.width), 'line')
}

/** The rows `[top, top + n)` of a drawing that keep row `y` in view. */
function windowOn(total: number, n: number, y: number): number {
  return Math.max(0, Math.min(y - Math.floor(n / 2), total - n))
}

/**
 * Copies `n` rows of a drawing into `c` at row `at`, scrolled to keep `focus`
 * in view, the cursor marked; in a list, with ▸ at the start of its row.
 */
function place(c: Canvas, d: Drawing, at: number, n: number, focus: string | undefined, mark: string | undefined, pick: (id: string) => Target, isList = false): void {
  const target = focus === undefined ? undefined : d.at.get(focus)
  const top = windowOn(d.canvas.height, n, target?.y ?? 0)
  const m = mark === undefined ? undefined : d.at.get(mark)
  if (m !== undefined) d.canvas.mark(m.y, m.x, m.x + m.w)
  if (m !== undefined && isList) d.canvas.put(0, m.y, '▸', 'key')
  const part = new Canvas(d.canvas.width)
  for (let y = top; y < Math.min(d.canvas.height, top + n); y++) part.rows.push(d.canvas.rows[y] ?? [])
  c.blit(part, 0, at)
  spots(c, d, 0, at - top, top, top + n, pick, isList)
}

/**
 * The nodes of a drawing copied in shifted by `dx`, `dy`, those of its rows
 * `[from, to)`, as spots that pick `pick(id)`; in a list, all of the row.
 */
function spots(c: Canvas, d: Drawing, dx: number, dy: number, from: number, to: number, pick: (id: string) => Target, isList = false): void {
  for (const [id, p] of d.at) {
    if (p.y < from || p.y >= Math.min(to, d.canvas.height)) continue
    if (isList) c.spot(0, p.y + dy, c.width, pick(id))
    else c.spot(p.x + dx, p.y + dy, p.w, pick(id))
  }
}

export const DOCKED_KEYS = '⏎ план  e правка  s спека  f окно  w работа'

/** `.agents › work`, the work's name standing out, and what is said at the right. */
function title(c: Canvas, work: string, right: string): void {
  c.put(0, 0, '.agents › ', 'dim')
  c.put(10, 0, cut(work, c.width - 10 - (right === '' ? 0 : right.length + 1)), 'accent')
  if (right !== '') c.put(c.width - right.length, 0, right, 'dim')
}

function header(c: Canvas, view: View): void {
  title(c, view.work?.name ?? '', view.pinned ? 'закреплена' : '')
  rule(c, 1)
}

function nothing(c: Canvas, view: View, keys: string): Canvas {
  header(c, view)
  row(c, 2, view.works.length === 0 ? 'В .agents нет планов работ.' : 'У работы нет этапов.', 'dim')
  keysRow(c, c.height - 1, keys)
  return c
}

/**
 * The docked panel, `width` by `height`: the stages a level a row, the
 * subtasks of the stage the cursor is on, what the cursor is on, the keys.
 * When it does not fit, the plain │ rows go first, then both graphs scroll to
 * keep the cursor in view.
 */
export function docked(view: View, width: number, height: number): Canvas {
  const c = new Canvas(width, Math.max(1, height))
  const work = view.work
  const cursor = work === undefined ? undefined : (view.cursor ?? defaultCursor(work))
  const stage = work === undefined ? undefined : shownStage(work, cursor)
  if (work === undefined || stage === undefined) return nothing(c, view, DOCKED_KEYS)

  const small = isSmall(work)
  const sg = stageGraph(work)
  const tg = taskGraph(stage)
  const meta = (n: Node) => (n.state === 'done' && n.status.commit !== undefined ? `${n.status.commit}${n.status.missing === true ? '?' : ''}` : undefined)
  const fixed = small ? 6 : 8
  const room = Math.max(0, height - fixed)
  let sd = small ? undefined : drawVertical(sg, width, { meta })
  const td = drawList(tg, width, { meta, layerTitle: layerTitleOf(stage) })
  if ((sd?.canvas.height ?? 0) + td.canvas.height > room && !small) sd = drawVertical(sg, width, { meta, compact: true })
  const sh = sd?.canvas.height ?? 0
  const fits = sh + td.canvas.height <= room
  const stageRows = fits ? sh : Math.min(sh, Math.max(3, Math.floor(room * 0.4)))
  const taskRows = Math.max(0, room - stageRows)

  header(c, view)
  let y = 2
  if (sd !== undefined) {
    row(c, y++, 'ЭТАПЫ', 'label', counted(sg))
    place(c, sd, y, stageRows, stage.id, cursor?.task === undefined ? stage.id : undefined, id => ({ stage: id }))
    y += stageRows
    rule(c, y++)
  }
  row(c, y++, small ? 'ПЛАН' : `ЭТАП ${stage.id} · ${stageName(stage).toUpperCase()}`, 'label', tg.nodes.length === 0 ? '' : counted(tg))
  if (tg.nodes.length === 0) row(c, y, stage.plan === undefined ? 'Плана этапа ещё нет.' : 'В плане этапа нет подзадач.', 'dim')
  else place(c, td, y, taskRows, cursor?.task, cursor?.task, id => ({ stage: stage.id, task: id }), true)

  rule(c, height - 3)
  const about = cursor?.task === undefined ? describe(sg, stage.id) : describe(tg, cursor.task)
  row(c, height - 2, view.message ?? about, view.message === undefined ? 'plain' : 'warn')
  keysRow(c, height - 1, DOCKED_KEYS)
  c.rows.length = Math.max(1, height)
  return c
}

/** The cursor `delta` subtasks on, within the stage it is in: the window's ←→. */
export function moveTask(work: Work, cursor: Cursor | undefined, delta: number): Cursor | undefined {
  const at = cursor ?? defaultCursor(work)
  const stage = shownStage(work, at)
  if (stage === undefined) return at
  const order = drawn(taskGraph(stage))
  if (order.length === 0) return { stage: stage.id }
  const i = order.findIndex(n => n.id === at?.task)
  const n = order[Math.max(0, Math.min(order.length - 1, i < 0 ? 0 : i + delta))]
  return n === undefined ? at : { stage: stage.id, task: n.id }
}

/** The cursor `delta` stages on, at that stage's current subtask: the window's ↑↓. */
export function moveStage(work: Work, cursor: Cursor | undefined, delta: number): Cursor | undefined {
  const at = cursor ?? defaultCursor(work)
  const order = drawn(stageGraph(work))
  const i = order.findIndex(n => n.id === at?.stage)
  const id = order[Math.max(0, Math.min(order.length - 1, (i < 0 ? 0 : i) + delta))]?.id
  return id === undefined ? at : (stageCursor(work, id) ?? at)
}

/** The cursor on a stage at its current subtask, as the window puts it. */
function stageCursor(work: Work, id: string): Cursor | undefined {
  const stage = work.stages.find(s => s.id === id)
  if (stage === undefined) return undefined
  const task = currentNode(drawn(taskGraph(stage)))
  return task === undefined ? { stage: stage.id } : { stage: stage.id, task: task.id }
}

/** Copies a drawing into `c` at row `y`, `n` rows, scrolled across and down to keep `focus` in view. */
function across(c: Canvas, d: Drawing, y: number, n: number, focus: string | undefined, marks: (string | undefined)[], pick: (id: string) => Target): void {
  for (const id of marks) {
    const m = id === undefined ? undefined : d.at.get(id)
    if (m !== undefined) d.canvas.mark(m.y, m.x, m.x + m.w)
  }
  const f = focus === undefined ? undefined : d.at.get(focus)
  // Scroll by whole columns: the leftmost column start that keeps the focus in view.
  const starts = [...new Set([0, ...[...d.at.values()].map(p => p.x)])].sort((a, b) => a - b)
  const left = f === undefined || d.canvas.width <= c.width ? 0 : (starts.find(x => x <= f.x && f.x + f.w <= x + c.width) ?? f.x)
  const top = f === undefined ? 0 : windowOn(d.canvas.height, n, f.y)
  const part = new Canvas(d.canvas.width)
  for (let r = top; r < Math.min(d.canvas.height, top + n); r++) part.rows.push(d.canvas.rows[r] ?? [])
  c.blit(part, -left, y)
  spots(c, d, -left, y - top, top, top + n, pick)
}

export const FLOAT_KEYS = '←→ подзадача  ↑↓ этап  ⏎ план  e правка  s спека  f панель  w работа'

/**
 * The floating window, `width` by `height`: the stages across, the subtasks
 * of the stage on the cursor across, by layer, a line about the cursor, the
 * keys. Wider graphs scroll across to keep the cursor in view.
 */
export function floating(view: View, width: number, height: number): Canvas {
  const c = new Canvas(width, Math.max(1, height))
  const work = view.work
  const cursor = work === undefined ? undefined : (view.cursor ?? defaultCursor(work))
  const stage = work === undefined ? undefined : shownStage(work, cursor)
  if (work === undefined || stage === undefined) return nothing(c, view, FLOAT_KEYS)

  const small = isSmall(work)
  const sg = stageGraph(work)
  const tg = taskGraph(stage)
  const right = `${view.pinned ? 'закреплена · ' : ''}${small ? '' : `этапы: ${counted(sg)}`}`
  title(c, work.name, right.replace(/ · $/, ''))
  let y = 1
  if (!small) {
    const sd = drawHorizontal(sg)
    const n = Math.min(sd.canvas.height, 3)
    across(c, sd, y, n, stage.id, [stage.id], id => stageCursor(work, id) ?? { stage: id })
    y += n
  }
  row(c, y++, small ? 'ПЛАН' : `ЭТАП ${stage.id} · ${stageName(stage).toUpperCase()}`, 'label', tg.nodes.length === 0 ? '' : counted(tg))
  if (tg.nodes.length === 0) row(c, y, stage.plan === undefined ? 'Плана этапа ещё нет.' : 'В плане этапа нет подзадач.', 'dim')
  else across(c, drawHorizontal(tg, { layerTitle: layerTitleOf(stage) }), y, Math.max(0, height - 2 - y), cursor?.task, [cursor?.task], id => ({ stage: stage.id, task: id }))

  const about = cursor?.task === undefined ? describe(sg, stage.id) : describe(tg, cursor.task)
  row(c, height - 2, view.message ?? about, view.message === undefined ? 'plain' : 'warn')
  keysRow(c, height - 1, FLOAT_KEYS)
  c.rows.length = Math.max(1, height)
  return c
}

/** The work picked from the list: pinned, or unpinned when it was the pinned one. */
export function picked(works: readonly Work[], index: number, pinned: string): string {
  const dir = works[index]?.dir ?? ''
  return dir === pinned ? '' : dir
}

/** The list of works `w` opens: each with its stages done and its current stage. */
export function picker(works: readonly Work[], shown: string, pinned: string, index: number, width: number, height: number): Canvas {
  const c = new Canvas(width, Math.max(1, height))
  row(c, 0, 'РАБОТЫ', 'label')
  const nameWidth = Math.max(16, ...works.map(w => w.name.length))
  const top = windowOn(works.length, Math.max(1, height - 3), index)
  works.slice(top, top + Math.max(1, height - 3)).forEach((w, i) => {
    const at = top + i
    const cur = currentStage(w)
    const done = w.stages.filter(s => s.status.status === 'done').length
    const where = cur === undefined || cur.id === '' ? '' : ` · ${cur.id} ${stageName(cur)}`
    const line = `${at === index ? '▸' : ' '} ${w.name.padEnd(nameWidth)}  ${done} из ${w.stages.length} этапов${where}${w.dir === pinned ? ' · закреплена' : ''}`
    row(c, 1 + i, line, w.dir === shown ? 'bold' : 'plain')
    if (at === index) c.mark(1 + i, 0, c.width)
    c.spot(0, 1 + i, c.width, { work: at })
  })
  keysRow(c, height - 1, '⏎ показать и закрепить  ↑↓ выбор  esc назад')
  c.rows.length = Math.max(1, height)
  return c
}
