// The plans of a work in `.agents`, as the stage-pipeline skills write them:
// a general plan of stages and a plan per stage of subtasks in layers. Pure:
// text in, model out. The skills' format is the one their section «Статусы и
// зависимости в планах» gives; plans written before it are read by their words.

export type Status = 'waiting' | 'planned' | 'spec' | 'in_progress' | 'done' | 'cancelled'

/** A status, the commit it names, and whether the repository lacks that commit (set when looked up). */
export type StatusField = { status: Status; commit?: string; missing?: true }

export type Deps = { ids: string[]; layers: number[] }

// The words of the format, each the first word of the field.
const WORDS: readonly [RegExp, Status][] = [
  [/^ожидает/, 'waiting'],
  [/^план(?![а-яё])/, 'planned'],
  [/^спека/, 'spec'],
  [/^в работе/, 'in_progress'],
  [/^принято/, 'done'],
  [/^отменено/, 'cancelled'],
]

// Words of plans from before the format, looked for anywhere, in this order.
const OLD_WORDS: readonly [RegExp, Status][] = [
  [/(^|[^а-яё])отмен[её]н/, 'cancelled'],
  [/(^|[^а-яё])(принят|выполнен|закоммичен|влит)/, 'done'],
  [/(^|[^а-яё])в работе/, 'in_progress'],
  [/(^|[^а-яё])согласован/, 'planned'],
]

const HASH = /^[0-9a-f]{7,40}$/

/** The status of a `**Статус:**` line or cell, and the commit it names. */
export function parseStatus(text: string): StatusField {
  const t = text.trim().toLowerCase()
  const status = WORDS.find(([re]) => re.test(t))?.[1] ?? OLD_WORDS.find(([re]) => re.test(t))?.[1] ?? 'waiting'
  const commit = [...text.matchAll(/`([^`]+)`/g)].map(m => m[1] ?? '').find(c => HASH.test(c))
  return commit === undefined ? { status } : { status, commit }
}

function range(from: string, to: string): string[] {
  const a = /^([A-Z]?)(\d+)$/.exec(from)
  const b = /^([A-Z]?)(\d+)$/.exec(to)
  if (a === null || b === null || a[1] !== b[1]) return [from, to]
  const width = (a[2] ?? '').length
  const out: string[] = []
  for (let n = Number(a[2]); n <= Number(b[2]); n++) out.push(`${a[1]}${String(n).padStart(width, '0')}`)
  return out
}

/**
 * The dependencies of a `**Зависит:**` line or cell: subtask ids (`S01`,
 * `P0`), stage numbers (`01`), ranges (`S01–S04`) and whole layers (`слой 1`).
 * Only the first sentence counts: plans from before the format go on there
 * with the files the subtask touches.
 */
export function parseDeps(text: string): Deps {
  const first = (text.split(/\.(\s|$)/)[0] ?? '').replace(/`[^`]*`/g, ' ')
  const ids: string[] = []
  const layers: number[] = []
  const token = /([A-Z]\d{1,3}|\d{2})\s*[–-]\s*([A-Z]\d{1,3}|\d{2})|слой\s+(\d+)|(?<![\w-])([A-Z]\d{1,3}|\d{2})(?![\w-])/g
  for (const m of first.matchAll(token)) {
    if (m[1] !== undefined && m[2] !== undefined) ids.push(...range(m[1], m[2]))
    else if (m[3] !== undefined) layers.push(Number(m[3]))
    else if (m[4] !== undefined) ids.push(m[4])
  }
  return { ids: [...new Set(ids)], layers: [...new Set(layers)] }
}

/** A stage as the general plan gives it. Its status is absent when no line gives one. */
export type PlannedStage = { id: string; name?: string; title: string; line: number; status?: StatusField; deps: string[] }

export type GeneralPlan = { title?: string; stages: PlannedStage[] }

const STAGE_HEADING = /^(#{2,4})\s+Этап\s+(\d+)\.?\s*(?:`([^`]+)`)?\s*(?:[—–-]\s*)?(.*)$/
const STATUS_LINE = /^\s*(?:[-*]\s+)?\*\*Статус\s*[:.]?\*\*\s*[:.]?\s*(.*)$/
const DEPS_LINE = /^\s*(?:[-*]\s+)?\*\*(?:Зависит(?:\s+от)?|Зависимости)\s*[:.]?\*\*\s*[:.]?\s*(.*)$/
const ARROWS_LINE = /Зависимост[а-яё]*\s*:\s*`?([^`]*→[^`]*)`?/

/** Text of a heading as shown: without backquotes. */
function plain(s: string): string {
  return s.replace(/`/g, '').trim()
}

function stageNumber(n: string): string {
  return n.padStart(2, '0')
}

/**
 * Stages from one line of arrows, as plans before the format wrote them:
 * `01 → 02 → {03, 04} → 05`. Each stage depends on every stage of the group
 * before it.
 */
function arrowDeps(lines: readonly string[]): Map<string, string[]> {
  const deps = new Map<string, string[]>()
  const line = lines.map(l => ARROWS_LINE.exec(l)).find(m => m !== null)
  if (line === undefined) return deps
  const groups = (line[1] ?? '').split('→').map(g => [...g.matchAll(/\d+/g)].map(m => stageNumber(m[0])))
  groups.forEach((group, i) => {
    for (const id of group) deps.set(id, i === 0 ? [] : (groups[i - 1] ?? []))
  })
  return deps
}

/**
 * The stages of a general plan: headings `### Этап NN. `NN-имя` — название`
 * with the `**Статус:**` and `**Зависит:**` lines under them. A stage whose
 * dependencies no line gives takes them from a line of arrows, or else
 * depends on the stage before it.
 */
export function parseGeneralPlan(text: string): GeneralPlan {
  const lines = text.split('\n')
  const title = lines.find(l => /^#\s/.test(l))
  const arrows = arrowDeps(lines)
  const stages: PlannedStage[] = []
  let level = 0
  let deps: string[] | undefined
  const close = () => {
    const stage = stages.at(-1)
    if (level === 0 || stage === undefined) return
    const before = stages.at(-2)
    stage.deps = deps ?? arrows.get(stage.id) ?? (before === undefined ? [] : [before.id])
  }
  lines.forEach((l, i) => {
    const heading = STAGE_HEADING.exec(l)
    if (heading !== null) {
      close()
      level = (heading[1] ?? '').length
      deps = undefined
      const name = heading[3]
      stages.push({ id: stageNumber(heading[2] ?? ''), ...(name === undefined ? {} : { name }), title: plain(heading[4] ?? ''), line: i + 1, deps: [] })
      return
    }
    const other = /^(#+)\s/.exec(l)
    if (other !== null && (other[1] ?? '').length <= level) {
      close()
      level = 0
      deps = undefined
      return
    }
    const stage = stages.at(-1)
    if (level === 0 || stage === undefined) return
    const status = STATUS_LINE.exec(l)
    if (status !== null && stage.status === undefined) stage.status = parseStatus(status[1] ?? '')
    const d = DEPS_LINE.exec(l)
    if (d !== null && deps === undefined) deps = parseDeps(d[1] ?? '').ids
  })
  close()
  return { ...(title === undefined ? {} : { title: plain(title.replace(/^#\s+/, '')) }), stages }
}

export type Subtask = { id: string; title: string; line: number; status: StatusField; deps: string[] }

/** A layer of a stage plan: its number, its subtasks, and what its line calls it. */
export type Layer = { n: number; ids: string[]; title?: string }

export type StagePlan = { title?: string; status?: StatusField; subtasks: Subtask[]; layers: Layer[] }

const ID = /^[A-Z]\d{1,3}$/
const SUBTASK_HEADING = /^(#{2,4})\s+([A-Z]\d{1,3})[.,:]?\s+(.*)$/
const LAYER_OF_FORMAT = /^\*\*Слой\s+(\d+)\s*:\*\*\s*(.*?)(?:\s+—\s+(.*))?$/
const LAYER_TITLE_IN_PROSE = /\*\*Слой\s+\d+\s*[—–-]\s*(.+?)\.?\*\*/
const LAYER_IN_PROSE = /\*\*Слой\s+(\d+)/

/** The cells of a table row; a `|` inside backquotes stays in its cell. */
function cells(row: string): string[] {
  const out: string[] = []
  let cell = ''
  let code = false
  for (const c of row.trim().replace(/^\||\|$/g, '')) {
    if (c === '`') code = !code
    if (c === '|' && !code) {
      out.push(cell.trim())
      cell = ''
    } else cell += c
  }
  out.push(cell.trim())
  return out
}

type Raw = { id: string; title: string; line: number; status?: string; deps?: string }

/** Subtasks of the table whose first column is the id: the format's form, and the one before it. */
function fromTable(lines: readonly string[]): Raw[] | undefined {
  const at = lines.findIndex((l, i) => /^\|/.test(l.trim()) && /^id$/i.test(plain(cells(l)[0] ?? '')) && /^\|[\s|:-]+\|?$/.test((lines[i + 1] ?? '').trim()))
  if (at < 0) return undefined
  const head = cells(lines[at] ?? '').map(plain)
  const column = (re: RegExp) => head.findIndex(h => re.test(h))
  const what = Math.max(1, column(/^(Что|Подзадача|Название)$/i))
  const deps = column(/^Завис/i)
  const status = column(/^Статус/i)
  const raw: Raw[] = []
  for (let i = at + 2; i < lines.length && /^\|/.test((lines[i] ?? '').trim()); i++) {
    const row = cells(lines[i] ?? '')
    const id = plain(row[0] ?? '').replace(/\*/g, '')
    if (!ID.test(id)) continue
    raw.push({
      id,
      title: plain(row[what] ?? ''),
      line: i + 1,
      ...(deps < 0 ? {} : { deps: row[deps] ?? '' }),
      ...(status < 0 ? {} : { status: row[status] ?? '' }),
    })
  }
  return raw
}

/** Subtasks as headings `## S03. Название`, with their fields under them. */
function fromSections(lines: readonly string[]): Raw[] {
  const raw: Raw[] = []
  let level = 0
  lines.forEach((l, i) => {
    const heading = SUBTASK_HEADING.exec(l)
    if (heading !== null) {
      level = (heading[1] ?? '').length
      raw.push({ id: heading[2] ?? '', title: plain(heading[3] ?? ''), line: i + 1 })
      return
    }
    const other = /^(#+)\s/.exec(l)
    if (other !== null && (other[1] ?? '').length <= level) level = 0
    const task = raw.at(-1)
    if (level === 0 || task === undefined) return
    const status = STATUS_LINE.exec(l)
    if (status !== null && task.status === undefined) task.status = status[1] ?? ''
    const deps = DEPS_LINE.exec(l)
    if (deps !== null && task.deps === undefined) task.deps = deps[1] ?? ''
  })
  return raw
}

/**
 * Layers from their lines: `**Слой N:** S01, S02 — пояснение` in the format,
 * or a line that starts with `**Слой N — название.**` and names its subtasks
 * in prose. The explanation, or the name, is the layer's title. A subtask
 * belongs to the first layer that names it.
 */
function layersOf(lines: readonly string[], known: ReadonlySet<string>): Layer[] {
  const layers: Layer[] = []
  const placed = new Set<string>()
  for (const l of lines) {
    const t = l.trim()
    const ofFormat = LAYER_OF_FORMAT.exec(t)
    const inProse = ofFormat === null ? LAYER_IN_PROSE.exec(t) : null
    const n = Number((ofFormat ?? inProse)?.[1] ?? NaN)
    if (Number.isNaN(n)) continue
    const text = (ofFormat === null ? t : ofFormat[2] ?? '').replace(/`[^`]*`/g, ' ')
    const named: string[] = []
    for (const m of text.matchAll(/([A-Z]\d{1,3})\s*[–-]\s*([A-Z]\d{1,3})|(?<![\w-])([A-Z]\d{1,3})(?![\w-])/g)) {
      named.push(...(m[1] !== undefined && m[2] !== undefined ? range(m[1], m[2]) : [m[3] ?? '']))
    }
    const ids = named.filter(id => known.has(id) && !placed.has(id))
    ids.forEach(id => placed.add(id))
    const title = plain(ofFormat === null ? (LAYER_TITLE_IN_PROSE.exec(t)?.[1] ?? '') : (ofFormat[3] ?? ''))
    const layer = layers.find(x => x.n === n)
    if (layer === undefined) layers.push({ n, ids: [...new Set(ids)], ...(title === '' ? {} : { title }) })
    else layer.ids.push(...ids)
  }
  return layers.filter(x => x.ids.length > 0)
}

/**
 * A stage's plan: its subtasks from the table whose first column is the id,
 * or else from headings `## S03. Название`; its layers; the status at its top.
 * Dependencies on whole layers become their subtasks; those on subtasks of
 * other stages are left out.
 */
export function parseStagePlan(text: string): StagePlan {
  const lines = text.split('\n')
  const title = lines.find(l => /^#\s/.test(l))
  const firstSection = lines.findIndex(l => /^##\s/.test(l))
  const top = (firstSection < 0 ? lines : lines.slice(0, firstSection)).map(l => STATUS_LINE.exec(l)).find(m => m !== null)
  const raw = fromTable(lines) ?? fromSections(lines)
  const known = new Set(raw.map(r => r.id))
  const layers = layersOf(lines, known)
  const subtasks = raw.map(r => {
    const d = parseDeps(r.deps ?? '')
    const deps = [...d.ids, ...d.layers.flatMap(n => layers.find(x => x.n === n)?.ids ?? [])]
    return { id: r.id, title: r.title, line: r.line, status: parseStatus(r.status ?? ''), deps: [...new Set(deps)].filter(id => known.has(id) && id !== r.id) }
  })
  return {
    ...(title === undefined ? {} : { title: plain(title.replace(/^#\s+/, '')) }),
    ...(top === undefined ? {} : { status: parseStatus(top[1] ?? '') }),
    subtasks,
    layers,
  }
}
