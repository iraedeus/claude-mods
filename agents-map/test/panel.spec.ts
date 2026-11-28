import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { Canvas } from '../src/draw.ts'
import { DOCKED_KEYS, FLOAT_KEYS, defaultCursor, docked, enterTasks, floating, leaveTasks, moveCursor, moveStage, moveTask, picked, picker } from '../src/panel.ts'
import type { Status, Subtask } from '../src/plans.ts'
import type { Stage, Work } from '../src/works.ts'

const plain = (c: Canvas) => c.lines(false).map(l => l.trimEnd())
const pad = (left: string, right: string, width = 44) => `${left}${' '.repeat(width - Array.from(left).length - Array.from(right).length)}${right}`

function stage(id: string, name: string, deps: string[], status: Status, commit?: string, subtasks: Subtask[] = [], layers: Stage['layers'] = []): Stage {
  return { id, name: `${id}-${name}`, title: name, status: commit === undefined ? { status } : { status, commit }, deps, subtasks, layers, plan: `/r/.agents/initializers/${id}-${name}/plan.md` }
}

const task = (id: string, title: string, deps: string[], status: Status, commit?: string): Subtask => ({
  id,
  title,
  line: 1,
  status: commit === undefined ? { status } : { status, commit },
  deps,
})

const wrappers = [
  task('P0', 'подготовка', [], 'done'),
  task('S01', 'ScriptedInitializer', ['P0'], 'done', '2b2a9b0'),
  task('S02', 'MultiStartInitializer', ['S01'], 'done', '1d722f2'),
  task('S03', 'экспорт MultiStart', ['S02'], 'done', '1f625b3'),
  task('S04', 'интеграционные тесты', ['S03'], 'in_progress'),
  task('S05', 'RefiningInitializer', ['S01', 'S02', 'S03', 'S04'], 'waiting'),
  task('S06', 'экспорт Refining', ['S05'], 'waiting'),
  task('S07', 'интеграция', ['S06'], 'waiting'),
  task('S08', 'композиция', ['S06'], 'waiting'),
  task('S09', 'мутанты, сверка с #65', ['S07', 'S08'], 'waiting'),
]

const initializers: Work = {
  name: 'initializers',
  dir: '/r/.agents/initializers',
  stages: [
    stage('01', 'core-prerequisites', [], 'done', '0c5d1ef'),
    stage('02', 'contracts', ['01'], 'done', 'ec41c11'),
    stage('03', 'partitioners', ['02'], 'done', '4d6eccb'),
    stage('04', 'component-estimation', ['01', '02'], 'done', '1871d9c'),
    stage('05', 'cluster-initializer', ['02', '03', '04'], 'done', 'fdb9ab1'),
    stage('06', 'wrappers', ['02', '05'], 'in_progress', undefined, wrappers, [
      { n: 1, ids: ['S01', 'S02', 'S03', 'S04'] },
      { n: 2, ids: ['S05', 'S06', 'S07', 'S08'] },
      { n: 3, ids: ['S09'] },
    ]),
    stage('07', 'acceptance', ['06'], 'waiting'),
    stage('08', 'docs', ['07'], 'waiting'),
  ],
}

const view = { works: [initializers], work: initializers, pinned: false }

test('the docked panel: the work, its stages, the subtasks of the current stage, the cursor on the one in progress', () => {
  const lines = plain(docked(view, 44, 40))

  assert.equal(lines.length, 40)
  assert.deepEqual(lines.slice(0, 7), [
    '.agents › initializers',
    '─'.repeat(44),
    'ЭТАПЫ                         5 из 8 приняты',
    '✓ 01 core-prerequisites              0c5d1ef',
    '│',
    '✓ 02 contracts                       ec41c11',
    '├─────────────────────┐',
  ])
  assert.deepEqual(lines.slice(15, 25), [
    '○ 08 docs',
    '─'.repeat(44),
    `ЭТАП 06 · WRAPPERS${' '.repeat(11)}4 из 10 приняты`,
    pad('СЛОЙ 1', '● 4/5'),
    '│ ✓ P0  подготовка',
    pad('│ ✓ S01 ScriptedInitializer', '2b2a9b0'),
    pad('│ ✓ S02 MultiStartInitializer', '1d722f2'),
    pad('│ ✓ S03 экспорт MultiStart', '1f625b3'),
    '▸ ● S04 интеграционные тесты',
    '',
  ])
  assert.deepEqual(lines.slice(-3), ['─'.repeat(44), 'S04 интеграционные тесты · в работе', DOCKED_KEYS])
  assert.match(docked(view, 44, 40).lines(true)[23] ?? '', /;1;4m●/)
})

test('a click picks what it lands on: a stage, a subtask anywhere on its row, nothing on the header', () => {
  const c = docked(view, 44, 40)

  assert.deepEqual(c.spotAt(2, 3), { stage: '01' })
  assert.deepEqual(c.spotAt(30, 23), { stage: '06', task: 'S04' })
  assert.deepEqual(c.spotAt(0, 22), { stage: '06', task: 'S03' })
  assert.equal(c.spotAt(0, 0), undefined)
  assert.equal(c.spotAt(0, 39), undefined)
})

test('a short panel drops the │ rows, then scrolls both graphs to keep the cursor and its stage in view', () => {
  const lines = plain(docked(view, 44, 20))

  assert.equal(lines.length, 20)
  assert.ok(lines.includes('● 06 wrappers'), lines.join('\n'))
  assert.ok(lines.includes('▸ ● S04 интеграционные тесты'), lines.join('\n'))
  assert.ok(!lines.includes('│'))
})

test('the cursor moves within its graph and stops at the ends; → goes into the subtasks of any stage, ← back to the stages', () => {
  assert.deepEqual(defaultCursor(initializers), { stage: '06', task: 'S04' })
  assert.deepEqual(moveCursor(initializers, { stage: '06', task: 'S04' }, 1), { stage: '06', task: 'S05' })
  assert.deepEqual(moveCursor(initializers, { stage: '06', task: 'P0' }, -1), { stage: '06', task: 'P0' })
  assert.deepEqual(moveCursor(initializers, { stage: '05' }, 3), { stage: '08' })
  assert.deepEqual(moveCursor(initializers, { stage: '01' }, -1), { stage: '01' })
  assert.deepEqual(moveCursor(initializers, { stage: '06', task: 'S09' }, 5), { stage: '06', task: 'S09' })
  assert.deepEqual(leaveTasks(initializers, { stage: '06', task: 'S04' }), { stage: '06' })
  assert.deepEqual(moveCursor(initializers, { stage: '06' }, -1), { stage: '05' })
  assert.deepEqual(enterTasks(initializers, { stage: '06' }), { stage: '06', task: 'S04' })
  assert.deepEqual(enterTasks(initializers, { stage: '05' }), { stage: '05' })
})

test('on a stage the panel shows that stage\'s subtasks and tells the stage', () => {
  const lines = plain(docked({ ...view, cursor: { stage: '05' } }, 44, 40))

  assert.ok(lines.includes('ЭТАП 05 · CLUSTER-INITIALIZER'), lines.join('\n'))
  assert.ok(lines.includes('Плана этапа ещё нет.') || lines.includes('В плане этапа нет подзадач.'))
  assert.equal(lines.at(-2), '05 cluster-initializer · принято fdb9ab1')
})

test('no works, or a message, are said where the cursor is told', () => {
  assert.equal(plain(docked({ works: [], pinned: false }, 44, 10))[2], 'В .agents нет планов работ.')
  assert.equal(plain(docked({ ...view, message: 'Спеки слоя 2 нет.' }, 44, 40)).at(-2), 'Спеки слоя 2 нет.')
  assert.equal(plain(docked({ ...view, pinned: true }, 44, 40))[0], `.agents › initializers${' '.repeat(12)}закреплена`)
})

test('the floating window: both graphs across, the stage and the subtask on the cursor marked, a line about it, the keys', () => {
  const c = floating(view, 100, 14)
  const lines = plain(c)

  assert.equal(lines.length, 14)
  assert.deepEqual(lines.slice(0, 4), [
    `.agents › initializers${' '.repeat(100 - 22 - 'этапы: 5 из 8 приняты'.length)}этапы: 5 из 8 приняты`,
    '✓ 01 ─▶ ✓ 02 ─┬─▶ ✓ 03 ─┬─▶ ✓ 05 ─▶ ● 06 ─▶ ○ 07 ─▶ ○ 08',
    '              └─▶ ✓ 04 ─┘',
    `ЭТАП 06 · WRAPPERS${' '.repeat(100 - 18 - 15)}4 из 10 приняты`,
  ])
  assert.equal(lines[5], '✓ P0 ─▶ ✓ S01 ─▶ ✓ S02 ─▶ ✓ S03 ─▶ ● S04 ─▶ ○ S05 ─▶ ○ S06 ─┬─▶ ○ S07 ─┬─▶ ○ S09')
  assert.deepEqual(lines.slice(-2), ['S04 интеграционные тесты · в работе', FLOAT_KEYS])
  const colored = c.lines(true)
  assert.match(colored[1] ?? '', /;1;4m●\x1b\[[0-9;]*;1;4m \x1b\[[0-9;]*;1;4m06/)
  assert.match(colored[5] ?? '', /;1;4m●\x1b\[[0-9;]*;1;4m \x1b\[[0-9;]*;1;4mS04/)
})

test('in the window a click on a stage goes to its current subtask, on a subtask to it', () => {
  const c = floating(view, 100, 14)

  assert.deepEqual(c.spotAt(1, 1), { stage: '01' })
  assert.deepEqual(c.spotAt(39, 1), { stage: '06', task: 'S04' })
  assert.deepEqual(c.spotAt(10, 5), { stage: '06', task: 'S01' })
  assert.equal(c.spotAt(6, 5), undefined)
})

test('a window scrolled across picks the subtask under the click, not the one drawn there unscrolled', () => {
  const c = floating({ ...view, cursor: { stage: '06', task: 'S09' } }, 40, 14)
  const row = plain(c)[5] ?? ''
  const x = row.indexOf('S09')

  assert.deepEqual(c.spotAt(x, 5), { stage: '06', task: 'S09' })
})

test('a window narrower than the graph scrolls it across to keep the cursor in view', () => {
  const lines = plain(floating({ ...view, cursor: { stage: '06', task: 'S09' } }, 40, 14))

  assert.ok(lines[5]?.startsWith('✓ S03') || lines[5]?.startsWith('● S04') || lines[5]?.startsWith('○ S05'), lines[5])
  assert.ok(lines[5]?.includes('○ S09'), lines[5])
})

test('in the window ←→ walk the subtasks of the stage, ↑↓ the stages, each to its current subtask', () => {
  assert.deepEqual(moveTask(initializers, { stage: '06', task: 'S04' }, 1), { stage: '06', task: 'S05' })
  assert.deepEqual(moveTask(initializers, { stage: '06', task: 'P0' }, -1), { stage: '06', task: 'P0' })
  assert.deepEqual(moveStage(initializers, { stage: '06', task: 'S04' }, -1), { stage: '05' })
  assert.deepEqual(moveStage(initializers, { stage: '05' }, 1), { stage: '06', task: 'S04' })
  assert.deepEqual(moveStage(initializers, { stage: '08' }, 1), { stage: '08' })
})

const chat: Work = { name: 'chat-folders', dir: '/r/.agents/chat-folders', stages: [stage('01', 'source', [], 'done'), stage('02', 'sidebar', ['01'], 'in_progress')] }

test('the list of works: each with its stages done and its current stage; the one shown, the one pinned', () => {
  const lines = plain(picker([chat, initializers], initializers.dir, initializers.dir, 0, 60, 8))

  assert.deepEqual(lines.slice(0, 4), [
    'РАБОТЫ',
    '▸ chat-folders      1 из 2 этапов · 02 sidebar',
    '  initializers      5 из 8 этапов · 06 wrappers · закреплена',
    '',
  ])
  assert.equal(lines.at(-1), '⏎ показать и закрепить  ↑↓ выбор  esc назад')
})

test('a click on a row of the list of works picks that work', () => {
  const c = picker([chat, initializers], initializers.dir, initializers.dir, 0, 60, 8)

  assert.deepEqual(c.spotAt(5, 2), { work: 1 })
  assert.deepEqual(c.spotAt(50, 1), { work: 0 })
  assert.equal(c.spotAt(5, 3), undefined)
})

test('picking a work pins it; picking the pinned one unpins it', () => {
  assert.equal(picked([chat, initializers], 1, ''), initializers.dir)
  assert.equal(picked([chat, initializers], 1, initializers.dir), '')
  assert.equal(picked([chat, initializers], 0, initializers.dir), chat.dir)
})
