// The agents-map block: the works planned in the repository's `.agents`, their
// stages and the subtasks of one stage, with their states. Redrawn when a plan,
// the branch or a commit changes, or the pane is resized.
//
//   agentsBlock.ts --cwd <a folder of the repository> [--pane <agent pane>] [--float] [--json]
//
// Docked, ↑↓ (k j) walk the graph the cursor is in, → (l, Tab) goes into the
// subtasks of the stage and ← (h) back to the stages; floating (`--float`, both
// graphs across), ←→ (h l) walk the subtasks and ↑↓ the stages. enter shows
// the plan of the node rendered (Typora, or $AGENTS_MAP_VIEWER), e edits it at
// the node's line in $EDITOR in a tmux popup, s shows the spec of the
// subtask's layer, f floats or docks the block, w lists the works to pin one,
// q quits. The mouse is the block's: a click puts the cursor on a node (or a
// row of the list of works), a double click shows its plan (or pins the work),
// the wheel is ↑↓.

import { execFileSync, spawn } from 'node:child_process'
import { readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { press } from './clicks.ts'
import type { Click } from './clicks.ts'
import { chooseWork } from './current.ts'
import { docked, enterTasks, floating, leaveTasks, moveCursor, moveStage, moveTask, picked, picker, shownStage, taskGraph } from './panel.ts'
import type { Canvas } from './draw.ts'
import type { Cursor } from './panel.ts'
import { loadWorks } from './works.ts'
import type { Work } from './works.ts'

/** A word for the shell: as it is when it is safe, else in single quotes. */
function shellQuote(s: string): string {
  return /^[A-Za-z0-9_./%:=@+-]+$/.test(s) ? s : `'${s.replaceAll("'", `'\\''`)}'`
}

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? undefined : process.argv[i + 1]
}

function quiet(cmd: string, args: string[]): string {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

/** The repository's top folder, or the folder itself outside git. */
function rootOf(cwd: string): string {
  return quiet('git', ['-C', cwd, 'rev-parse', '--show-toplevel']) || cwd
}

const cwd = arg('cwd') ?? process.cwd()
const root = rootOf(cwd)

if (process.argv.includes('--json')) {
  process.stdout.write(`${JSON.stringify(loadWorks(root), null, 2)}\n`)
  process.exit(0)
}

/** The agent's pane: the workspace keeps the pinned work there. */
const pane = arg('pane') ?? ''
const self = process.env.TMUX_PANE ?? ''
/** Where the pin is kept: on the agent's pane. */
const PIN = '@agents-map-work'
const isFloat = process.argv.includes('--float')

let works: Work[] = []
let work: Work | undefined
let pinned = ''
/** The work the agent's adapter handed over: `--set work=<folder>`. */
let followed = ''
let cursor: Cursor | undefined
let message: string | undefined
let seen = ''
/** The row of the list of works, while it is open. */
let picking: number | undefined
/** What was drawn last: where a click lands. */
let drawnCanvas: Canvas | undefined

function gitPath(name: string): string {
  const p = quiet('git', ['-C', root, 'rev-parse', '--git-path', name])
  return p === '' ? '' : isAbsolute(p) ? p : join(root, p)
}

const headFile = gitPath('HEAD')

/** The pane options the block follows: the pin, and the work the agent's adapter handed over. */
function paneOptions(): Record<string, string> {
  if (pane === '') return {}
  const out: Record<string, string> = {}
  for (const line of quiet('tmux', ['show-options', '-p', '-t', pane]).split('\n')) {
    const m = /^(@[\w-]+) "?(.*?)"?$/.exec(line)
    if (m?.[1] !== undefined) out[m[1]] = m[2] ?? ''
  }
  return out
}

/** A folder as git names it: through its links. */
function real(path: string): string {
  try {
    return path === '' ? '' : realpathSync(path)
  } catch {
    return path
  }
}

function mtime(path: string): number {
  try {
    return statSync(path).mtimeMs
  } catch {
    return 0
  }
}

function list(dir: string): string[] {
  try {
    return readdirSync(dir)
  } catch {
    return []
  }
}

/** The files whose change means a redraw: plans, folders that gain stages, the branch and its commit. */
function watched(): string[] {
  const agents = join(root, '.agents')
  const files = [agents, join(root, 'general-plan.md'), headFile]
  for (const w of list(agents)) {
    const dir = join(agents, w)
    files.push(dir, join(dir, 'plan.md'), join(dir, 'general-plan.md'))
    for (const s of list(dir)) if (/^\d{2}-/.test(s)) files.push(join(dir, s, 'plan.md'), join(dir, s, 'specs'))
  }
  const head = (() => {
    try {
      return readFileSync(headFile, 'utf8').trim()
    } catch {
      return ''
    }
  })()
  if (head.startsWith('ref: ')) files.push(gitPath(head.slice(5)))
  return files
}

/** When a work's plans last changed. */
function changed(w: Work): number {
  return Math.max(0, ...[w.generalPlan ?? '', ...w.stages.map(s => s.plan ?? '')].filter(p => p !== '').map(mtime))
}

function reload(): void {
  works = loadWorks(root)
  const before = work?.dir
  // symbolic-ref names the branch before its first commit too.
  const branch = quiet('git', ['-C', root, 'symbolic-ref', '--short', '-q', 'HEAD'])
  work = chooseWork(works, { pinned, agent: followed, ...(branch === '' ? {} : { branch }), changed })
  if (work?.dir !== before) cursor = undefined
}

function draw(): void {
  // One column spare at the right: terminals that cut the last one cut no text.
  const columns = Math.max(10, (process.stdout.columns ?? 45) - 1)
  const rows = process.stdout.rows ?? 20
  const view = { works, ...(work === undefined ? {} : { work }), pinned: pinned !== '' && work?.dir === pinned, ...(cursor === undefined ? {} : { cursor }), ...(message === undefined ? {} : { message }) }
  const canvas =
    picking !== undefined ? picker(works, work?.dir ?? '', pinned, picking, columns, rows) : isFloat ? floating(view, columns, rows) : docked(view, columns, rows)
  drawnCanvas = canvas
  process.stdout.write(`\x1b[H${canvas.lines(true).map(l => `${l}\x1b[K`).join('\r\n')}\x1b[J`)
}

function tick(force = false): void {
  const options = paneOptions()
  pinned = real(options[PIN] ?? '')
  followed = real(options['@ws-var-work'] ?? '')
  const stamp = [pinned, followed, ...watched().map(f => `${f}:${mtime(f)}`)].join('\n')
  if (stamp === seen && !force) return
  seen = stamp
  reload()
  draw()
}

/** Starts a program apart from the block: a GUI or tmux, which the block does not wait for. */
function launch(argv: string[]): void {
  const [cmd, ...args] = argv
  if (cmd === undefined) return
  const child = spawn(cmd, args, { stdio: 'ignore', detached: true })
  child.on('error', () => undefined)
  child.unref()
}

/** Opens `file` at `line` in the person's editor, in a tmux popup over the block, in the terminal's own colours. */
function edit(file: string, line: number): void {
  const editor = process.env.VISUAL || process.env.EDITOR || 'vi'
  const command = `${editor} +${line} ${shellQuote(file)}`
  launch(['tmux', 'display-popup', '-E', '-w', '90%', '-h', '90%', '-s', 'bg=default,fg=default', ...(self === '' ? [] : ['-t', self]), '-d', dirname(file), '-T', ' plan ', command])
}

/** The Exec line of a desktop entry, its field codes left out. */
function desktopExec(path: string): string | undefined {
  try {
    const exec = /^Exec=(.*)$/m.exec(readFileSync(path, 'utf8'))?.[1]
    return exec?.replace(/\s*%[a-zA-Z]/g, '').trim() || undefined
  } catch {
    return undefined
  }
}

/**
 * The command that shows markdown rendered, the file to go after it:
 * $AGENTS_MAP_VIEWER, else Typora on the PATH or from its desktop entry.
 */
function viewer(): string[] | undefined {
  const own = process.env.AGENTS_MAP_VIEWER
  if (own !== undefined && own !== '') return ['sh', '-c', `${own} "$1"`, 'sh']
  const onPath = quiet('sh', ['-c', 'command -v typora'])
  if (onPath !== '') return [onPath]
  const data = [process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), ...(process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':'), '/var/lib/flatpak/exports/share']
  for (const dir of data) {
    for (const name of ['typora.desktop', 'io.typora.Typora.desktop']) {
      const exec = desktopExec(join(dir, 'applications', name))
      if (exec !== undefined) return ['sh', '-c', `${exec} "$1"`, 'sh']
    }
  }
  return undefined
}

/** Shows `file` rendered; without a viewer, opens it in the editor at `line`. */
function view(file: string, line: number): void {
  const argv = viewer()
  if (argv === undefined) return edit(file, line)
  launch([...argv, file])
  message = `Открыто: ${file.split('/').slice(-2).join('/')}`
}

/** The plan of what the cursor is on and its line: a subtask in its stage's plan, a stage in the general plan. */
function planOfCursor(): { file: string; line: number } | undefined {
  if (work === undefined) return undefined
  const stage = shownStage(work, cursor)
  if (stage === undefined) return undefined
  const task = stage.subtasks.find(t => t.id === cursor?.task)
  if (task !== undefined && stage.plan !== undefined) return { file: stage.plan, line: task.line }
  if (work.generalPlan !== undefined && stage.line !== undefined) return { file: work.generalPlan, line: stage.line }
  if (stage.plan !== undefined) return { file: stage.plan, line: 1 }
  message = 'У этапа нет плана.'
  return undefined
}

function openPlan(how: (file: string, line: number) => void): void {
  const at = planOfCursor()
  if (at !== undefined) how(at.file, at.line)
}

/** The spec of the subtask's layer, at the subtask's heading. */
function openSpec(): void {
  if (work === undefined) return
  const stage = shownStage(work, cursor)
  const id = cursor?.task
  if (stage?.plan === undefined || id === undefined) {
    message = 'Спека есть только у подзадачи.'
    return
  }
  const layer = taskGraph(stage).nodes.find(n => n.id === id)?.layer
  const file = join(dirname(stage.plan), 'specs', `layer-${layer ?? 1}.md`)
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    message = `Спеки слоя ${layer ?? 1} нет.`
    return
  }
  const lines = text.split('\n')
  const word = new RegExp(`(^|[^\\w])${id}([^\\w]|$)`)
  const at = lines.findIndex(l => /^#/.test(l) && word.test(l))
  view(file, (at < 0 ? Math.max(0, lines.findIndex(l => word.test(l))) : at) + 1)
}

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), '..', 'blocks', 'agents')

/** This block's command line, docked or floating. */
function selfCommand(float: boolean): string {
  return [SCRIPT, '--cwd', cwd, ...(pane === '' ? [] : ['--pane', pane]), ...(float ? ['--float'] : [])].map(shellQuote).join(' ')
}

/** The floating window's box: 72 by 12 in the middle of the window, or less in a small one. */
function floatBox(): string[] {
  const [w = 80, h = 24] = quiet('tmux', ['display-message', '-p', '-t', self, '#{window_width} #{window_height}']).split(' ').map(Number)
  const bw = Math.min(72, w)
  const bh = Math.min(12, h)
  return ['-x', String(bw), '-y', String(bh), '-X', String(Math.max(0, Math.floor((w - bw) / 2))), '-Y', String(Math.max(0, Math.floor((h - bh) / 2)))]
}

/**
 * Floats the block, or docks it. A block of tmux-workspace is restarted by
 * the workspace in its other view; one started by hand starts its other view
 * itself, a floating pane in the middle (its borders drag to resize) or a
 * split beside the agent, and closes.
 */
function toggleFloat(): void {
  if (self === '') {
    message = 'Окно открывается только внутри tmux.'
    return
  }
  const cli = quiet('tmux', ['show-options', '-g', '-v', '-q', '@ws-cli'])
  const isBlock = quiet('tmux', ['show-options', '-p', '-qv', '-t', self, '@ws-block']) !== ''
  if (cli !== '' && isBlock) return launch([cli, '--quiet', 'toggle-float', '--pane', self])
  const other = isFloat
    ? ['split-window', '-h', '-l', '46', '-t', pane === '' ? self : pane, selfCommand(false)]
    : ['new-pane', ...floatBox(), '-t', self, selfCommand(true)]
  launch(['tmux', ...other, ';', 'kill-pane', '-t', self])
}

/** Pins the work picked from the list on the agent's pane, or unpins it. */
function pin(index: number): void {
  const dir = picked(works, index, pinned)
  if (pane === '') {
    message = 'Работу закрепляет блок рядом с агентом.'
    return
  }
  quiet('tmux', dir === '' ? ['set-option', '-p', '-u', '-t', pane, PIN] : ['set-option', '-p', '-t', pane, PIN, dir])
  tick(true)
}

function onPickerKey(key: string): void {
  const at = picking ?? 0
  if (key === '\x1b' || key === 'w' || key === 'q') picking = undefined
  else if (key === '\x1b[A' || key === 'k') picking = Math.max(0, at - 1)
  else if (key === '\x1b[B' || key === 'j') picking = Math.min(works.length - 1, at + 1)
  else if (key === '\r') {
    picking = undefined
    pin(at)
  }
  draw()
}

const UP = ['\x1b[A', 'k']
const DOWN = ['\x1b[B', 'j']
const LEFT = ['\x1b[D', 'h']
const RIGHT = ['\x1b[C', 'l']

function onKey(key: string): void {
  if (key === '\x03') process.exit(0)
  if (picking !== undefined) return onPickerKey(key)
  message = undefined
  if (key === 'q') process.exit(0)
  if (work !== undefined && isFloat) {
    if (UP.includes(key)) cursor = moveStage(work, cursor, -1)
    else if (DOWN.includes(key)) cursor = moveStage(work, cursor, 1)
    else if (LEFT.includes(key)) cursor = moveTask(work, cursor, -1)
    else if (RIGHT.includes(key)) cursor = moveTask(work, cursor, 1)
  } else if (work !== undefined && UP.includes(key)) cursor = moveCursor(work, cursor, -1)
  else if (work !== undefined && DOWN.includes(key)) cursor = moveCursor(work, cursor, 1)
  else if (work !== undefined && (RIGHT.includes(key) || key === '\t')) cursor = enterTasks(work, cursor)
  else if (work !== undefined && LEFT.includes(key)) cursor = leaveTasks(work, cursor)
  if (key === 'w') picking = Math.max(0, works.findIndex(w => w.dir === work?.dir))
  else if (key === '\r') openPlan(view)
  else if (key === 'e') openPlan(edit)
  else if (key === 's') openSpec()
  else if (key === 'f') toggleFloat()
  else if (key === 'r') return tick(true)
  draw()
}

/** The last press that picked something, for a double click. */
let lastClick: Click | undefined

/**
 * A mouse event, as SGR reports it (`ESC [ < b ; x ; y M`, `m` released): a
 * press of the left button picks what it lands on, a second one soon after on
 * the same cell opens what the first picked (see `press`), the wheel walks as ↑↓.
 */
function onMouse(seq: string): void {
  const m = /^\x1b\[<(\d+);(\d+);(\d+)([Mm])$/.exec(seq)
  if (m === null || m[4] !== 'M') return
  const button = Number(m[1])
  if (button === 64) return onKey(UP[0] ?? '')
  if (button === 65) return onKey(DOWN[0] ?? '')
  if (button !== 0) return
  const { target, double, last } = press(lastClick, Number(m[2]) - 1, Number(m[3]) - 1, Date.now(), (x, y) => drawnCanvas?.spotAt(x, y))
  lastClick = last
  if (target === undefined) return
  message = undefined
  if ('work' in target) {
    if (picking === undefined) return
    picking = target.work
    if (double) {
      picking = undefined
      return pin(target.work)
    }
  } else {
    cursor = target
    if (double) openPlan(view)
  }
  draw()
}

// The mouse too (1000: presses, releases and the wheel; 1006: as SGR), so a
// double click is the block's and not tmux copying the word under it.
process.stdout.write('\x1b[?1049h\x1b[?25l\x1b[?1000h\x1b[?1006h')
process.on('exit', () => process.stdout.write('\x1b[?1006l\x1b[?1000l\x1b[?25h\x1b[?1049l'))
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
/** The keys in a chunk of input: mouse events are `ESC [ < …`, arrows `ESC [ x`, Esc alone is `ESC`. */
function keys(chunk: string): string[] {
  return chunk.match(/\x1b\[<[0-9;]*[Mm]|\x1b\[[0-9;]*[A-Za-z~]|\x1bO[A-Za-z]|\x1b|[^\x1b]/gu) ?? []
}

process.stdin.on('data', (chunk: string) => {
  for (const key of keys(chunk)) {
    if (key.startsWith('\x1b[<')) onMouse(key)
    else onKey(key.replace(/^\x1bO/, '\x1b['))
  }
})
process.stdout.on('resize', draw)
setInterval(tick, 700)
tick(true)
