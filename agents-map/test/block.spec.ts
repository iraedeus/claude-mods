// The agents-map block in a real tmux on a socket of its own.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const BLOCK = join(dirname(fileURLToPath(import.meta.url)), '..', 'blocks', 'agents')
const SOCKET = `agents-map-test-${process.pid}`
const repo = mkdtempSync(join(tmpdir(), 'agents-map-block-'))
// Stands for Typora: notes the file it was asked to show.
const shown = join(repo, 'shown.txt')
const viewerScript = join(repo, 'viewer.sh')
const t = (...args: string[]) => execFileSync('tmux', ['-L', SOCKET, ...args], { encoding: 'utf8' })

function write(path: string, text: string): void {
  mkdirSync(dirname(join(repo, path)), { recursive: true })
  writeFileSync(join(repo, path), text)
}

const plan = (s02: string) => `# Этап 01

| ID | Что | Зависит | Статус |
| --- | --- | --- | --- |
| S01 | Модель | — | принято |
| S02 | Разбор | S01 | ${s02} |
| S03 | Вид | S02 | ожидает |

**Слой 1:** S01, S02, S03
`

async function until(what: string, ok: () => boolean): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (ok()) return
    await new Promise(r => setTimeout(r, 100))
  }
  assert.fail(`timed out: ${what}`)
}

let main = ''
let block = ''
const screen = () => t('capture-pane', '-p', '-t', block)

before(() => {
  delete process.env.TMUX
  writeFileSync(viewerScript, `#!/bin/sh\nprintf %s "$1" > ${shown}\n`, { mode: 0o755 })
  process.env.AGENTS_MAP_VIEWER = viewerScript
  execFileSync('git', ['init', '-q', '-b', 'iraedeus/map-panel', repo])
  write('.agents/map/general-plan.md', '### Этап 01. `01-core` — ядро\n\n**Статус:** в работе\n**Зависит:** —\n\n### Этап 02. `02-view` — вид\n\n**Статус:** ожидает\n**Зависит:** 01\n')
  write('.agents/map/01-core/plan.md', plan('в работе'))
  write('.agents/other/plan.md', '# Другая работа\n')
  // The other work's plan changed last: the branch, with no commit yet, must still win.
  utimesSync(join(repo, '.agents/other/plan.md'), new Date(), new Date(Date.now() + 60_000))
  t('-f', '/dev/null', 'new-session', '-d', '-s', 'test', '-x', '120', '-y', '30', 'sleep 600')
  main = t('display-message', '-p', '-t', 'test', '#{pane_id}').trim()
  block = t('split-window', '-d', '-h', '-l', '46', '-P', '-F', '#{pane_id}', '-t', main, `${BLOCK} --cwd ${repo} --pane ${main}`).trim()
})

after(() => {
  try {
    execFileSync('tmux', ['-L', SOCKET, 'kill-server'])
  } catch {
    // Gone already.
  }
  rmSync(repo, { recursive: true, force: true })
})

test('the block draws the work the branch names: its stages and the subtasks of the current one', async () => {
  await until('drawn', () => screen().includes('ЭТАП 01 · CORE'))
  const s = screen()
  assert.match(s, /\.agents › map/)
  assert.match(s, /● 01 core/)
  assert.match(s, /● S02 Разбор/)
  assert.match(s, /S02 Разбор · в работе/)
})

test('j moves the cursor, and the line under the graphs tells what it is on', async () => {
  t('send-keys', '-t', block, 'j')
  await until('moved', () => screen().includes('S03 Вид · ждёт S02'))
})

test('← goes to the stages, ↓ to the next one, → into its subtasks', async () => {
  t('send-keys', '-t', block, 'h')
  await until('on the stage', () => screen().includes('01 core · в работе'))
  t('send-keys', '-t', block, 'j')
  await until('next stage', () => screen().includes('02 view · ждёт 01') && screen().includes('ЭТАП 02 · VIEW'))
  t('send-keys', '-t', block, 'k', 'l')
  await until('into the subtasks', () => screen().includes('S02 Разбор · в работе'))
  t('send-keys', '-t', block, 'j')
  await until('back where it was', () => screen().includes('S03 Вид · ждёт S02'))
})

test('enter shows the plan of the subtask rendered, in the viewer', async () => {
  t('send-keys', '-t', block, 'Enter')
  await until('shown', () => {
    try {
      return readFileSync(shown, 'utf8') === join(repo, '.agents/map/01-core/plan.md')
    } catch {
      return false
    }
  })
})

test('a plan that changes is drawn again', async () => {
  write('.agents/map/01-core/plan.md', plan('принято'))
  await until('redrawn', () => screen().includes('✓ S02 Разбор'))
})

test('s on a subtask whose layer has no spec says so', async () => {
  t('send-keys', '-t', block, 's')
  await until('said', () => screen().includes('Спеки слоя 1 нет.'))
})

test('a work pinned on the agent\'s pane is shown instead, and said to be pinned', async () => {
  t('set-option', '-p', '-t', main, '@agents-map-work', join(repo, '.agents/other'))
  await until('pinned', () => screen().includes('.agents › other') && screen().includes('закреплена'))
  t('set-option', '-p', '-u', '-t', main, '@agents-map-work')
  await until('unpinned', () => screen().includes('.agents › map'))
})

test('the work the agent handed over (@ws-var-work) is shown; a pinned one still wins', async () => {
  t('set-option', '-p', '-t', main, '@ws-var-work', join(repo, '.agents/other'))
  await until('followed', () => screen().includes('.agents › other') && !screen().includes('закреплена'))
  t('set-option', '-p', '-t', main, '@agents-map-work', join(repo, '.agents/map'))
  await until('pinned wins', () => screen().includes('.agents › map') && screen().includes('закреплена'))
  t('set-option', '-p', '-u', '-t', main, '@agents-map-work')
  t('set-option', '-p', '-u', '-t', main, '@ws-var-work')
  await until('back to the branch', () => screen().includes('.agents › map') && !screen().includes('закреплена'))
})

test('f, without tmux-workspace, floats the block in the middle and docks it back', async () => {
  const floating = () => t('list-panes', '-t', main, '-F', '#{pane_id} #{pane_floating_flag}').split('\n').find(l => l.endsWith(' 1'))?.split(' ')[0]
  t('send-keys', '-t', block, 'f')
  await until('floating', () => floating() !== undefined)
  block = floating() ?? ''
  await until('its floating view', () => screen().includes('←→ подзадача'))
  t('send-keys', '-t', block, 'f')
  await until('docked', () => floating() === undefined && t('list-panes', '-t', main, '-F', '#{pane_id}').trim().split('\n').length === 2)
  block = t('list-panes', '-t', main, '-F', '#{pane_id}').trim().split('\n').find(id => id !== main) ?? ''
  await until('its docked view', () => screen().includes('ЭТАПЫ'))
})

test('q closes the block', async () => {
  t('send-keys', '-t', block, 'q')
  await until('closed', () => !t('list-panes', '-t', main, '-F', '#{pane_id}').includes(block))
})

test('floating, both graphs go across; ↓ shows the next stage, → the next subtask', async () => {
  block = t('split-window', '-d', '-h', '-l', '80', '-P', '-F', '#{pane_id}', '-t', main, `${BLOCK} --cwd ${repo} --pane ${main} --float`).trim()
  await until('drawn', () => screen().includes('ЭТАП 01 · CORE') && screen().includes('✓ S01 ─▶'))
  t('send-keys', '-t', block, 'j')
  await until('next stage', () => screen().includes('ЭТАП 02 · VIEW'))
  t('send-keys', '-t', block, 'k')
  await until('back', () => screen().includes('ЭТАП 01 · CORE'))
  t('send-keys', '-t', block, 'l')
  await until('next subtask', () => screen().includes('S03 Вид · можно начинать'))
})

test('w lists the works; enter pins the one picked, and picking it again unpins it', async () => {
  t('send-keys', '-t', block, 'w')
  await until('listed', () => screen().includes('РАБОТЫ'))
  t('send-keys', '-t', block, 'j', 'Enter')
  await until('pinned', () => screen().includes('.agents › other') && screen().includes('закреплена'))
  assert.equal(t('show-options', '-p', '-qv', '-t', main, '@agents-map-work').trim(), join(repo, '.agents/other'))
  t('send-keys', '-t', block, 'w')
  await until('listed again', () => screen().includes('РАБОТЫ'))
  t('send-keys', '-t', block, 'Enter')
  await until('unpinned', () => screen().includes('.agents › map'))
  assert.equal(t('show-options', '-p', '-qv', '-t', main, '@agents-map-work').trim(), '')
})

/** A mouse event as a terminal that reports them (SGR) sends it: button `b` at cell `x`, row `y`, from 0. */
function mouse(b: number, x: number, y: number, end = 'M'): void {
  const hex = Buffer.from(`\x1b[<${b};${x + 1};${y + 1}${end}`).toString('hex').match(/../g) ?? []
  t('send-keys', '-t', block, '-H', ...hex)
}

const rowOf = (text: string) => screen().split('\n').findIndex(l => l.includes(text))

test('the block takes the mouse, so a double click is its own and not tmux copying a word', async () => {
  await until('mouse on', () => t('display-message', '-p', '-t', block, '#{mouse_any_flag}').trim() === '1')
})

test('a click puts the cursor on what it lands on; a double click shows its plan; the wheel walks', async () => {
  t('kill-pane', '-t', block)
  block = t('split-window', '-d', '-h', '-l', '46', '-P', '-F', '#{pane_id}', '-t', main, `${BLOCK} --cwd ${repo} --pane ${main}`).trim()
  await until('drawn', () => screen().includes('ЭТАП 01 · CORE'))
  mouse(0, 6, rowOf('S03 Вид'))
  mouse(0, 6, rowOf('S03 Вид'), 'm')
  await until('on S03', () => screen().includes('S03 Вид · можно начинать'))
  mouse(0, 2, rowOf('02 view'))
  await until('on stage 02', () => screen().includes('02 view · ждёт 01') && screen().includes('ЭТАП 02 · VIEW'))
  rmSync(shown, { force: true })
  mouse(0, 2, rowOf('02 view'))
  await until('its plan shown', () => {
    try {
      return readFileSync(shown, 'utf8') === join(repo, '.agents/map/general-plan.md')
    } catch {
      return false
    }
  })
  mouse(64, 2, 5)
  await until('the wheel up', () => screen().includes('01 core · в работе'))
  mouse(65, 2, 5)
  await until('and down', () => screen().includes('02 view · ждёт 01'))
})
