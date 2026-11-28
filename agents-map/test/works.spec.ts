import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { findWorks, loadWork, loadWorks } from '../src/works.ts'

const block = join(dirname(fileURLToPath(import.meta.url)), '..', 'blocks', 'agents')

function repo(files: Record<string, string> | ((head: string) => Record<string, string>)): { root: string; head: string } {
  const root = mkdtempSync(join(tmpdir(), 'agents-map-'))
  const git = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim()
  git('init', '-q')
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'start')
  const head = git('rev-parse', '--short', 'HEAD')
  for (const [path, text] of Object.entries(typeof files === 'function' ? files(head) : files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return { root, head }
}

const general = (head: string) => `# Общий план

### Этап 01. \`01-core\` — ядро

**Статус:** принято \`${head}\`
**Зависит:** —

### Этап 02. \`02-panel\` — панель

**Статус:** ожидает
**Зависит:** 01
`

const stage = (head: string) => `# Этап 01

**Статус:** в работе

| ID | Что | Зависит | Статус |
| --- | --- | --- | --- |
| S01 | Модель | — | принято \`${head}\` |
| S02 | Разбор | S01 | принято \`abcdef1\` |
`

test('a work is a folder of .agents with a plan, a general plan, or stage folders with plans; nothing else is', () => {
  const { root } = repo({
    '.agents/full/general-plan.md': '# План\n',
    '.agents/small/plan.md': '# План\n',
    '.agents/stages/01-first/plan.md': '# Этап\n',
    '.agents/skills/resume/SKILL.md': '# Скилл\n',
    '.agents/docs-text/01-index.md': '# Текст\n',
    '.agents/empty-stage/01-first/notes.md': '# Заметки\n',
  })

  assert.deepEqual(findWorks(root).map(w => w.slice(root.length)), ['/.agents/full', '/.agents/small', '/.agents/stages'])
  assert.deepEqual(findWorks(join(root, 'nowhere')), [])
})

test('a work: the stages of its general plan, each with the plan of its folder; the stage status of the general plan wins', () => {
  const { root } = repo({
    '.agents/map/general-plan.md': general('0000000'),
    '.agents/map/01-core/plan.md': stage('1111111'),
  })
  const work = loadWork(root, join(root, '.agents/map'))

  assert.equal(work.name, 'map')
  assert.equal(work.title, 'Общий план')
  assert.equal(work.generalPlan, join(root, '.agents/map/general-plan.md'))
  assert.deepEqual(work.stages.map(s => [s.id, s.name, s.title, s.status.status, s.deps, s.line, s.plan?.slice(root.length)]), [
    ['01', '01-core', 'ядро', 'done', [], 3, '/.agents/map/01-core/plan.md'],
    ['02', '02-panel', 'панель', 'waiting', ['01'], 8, undefined],
  ])
  assert.deepEqual(work.stages[0]?.subtasks.map(t => t.id), ['S01', 'S02'])
  assert.deepEqual(work.stages[1]?.subtasks, [])
})

test('commits a status names are looked up in git: one the repository lacks is marked missing', () => {
  const { root, head } = repo(h => ({
    '.agents/map/general-plan.md': general(h),
    '.agents/map/01-core/plan.md': stage(h),
  }))
  const [first] = loadWork(root, join(root, '.agents/map')).stages

  assert.deepEqual(first?.status, { status: 'done', commit: head })
  assert.deepEqual(first?.subtasks.map(t => t.status), [
    { status: 'done', commit: head },
    { status: 'done', commit: 'abcdef1', missing: true },
  ])
})

test('with no status in the general plan, a stage takes its plan\'s; a stage with a plan and no status is planned, one with work in its subtasks in progress', () => {
  const { root } = repo({
    '.agents/w/01-a/plan.md': '# Этап А\n\n**Статус:** в работе\n',
    '.agents/w/02-b/plan.md': '# Этап Б\n\n| ID | Что | Статус |\n| --- | --- | --- |\n| S01 | x | в работе |\n',
    '.agents/w/03-c/plan.md': '# Этап В\n\n| ID | Что |\n| --- | --- |\n| S01 | x |\n',
  })
  const stages = loadWork(root, join(root, '.agents/w')).stages

  assert.deepEqual(stages.map(s => [s.id, s.name, s.title, s.status.status, s.deps]), [
    ['01', '01-a', 'Этап А', 'in_progress', []],
    ['02', '02-b', 'Этап Б', 'in_progress', ['01']],
    ['03', '03-c', 'Этап В', 'planned', ['02']],
  ])
})

test('a general plan at the root of the repository belongs to the work whose stage folders it names', () => {
  const { root } = repo({
    'general-plan.md': '# Общий план\n\n### Этап 01. `01-core-prerequisites` — общее\n\n- **Статус:** выполнен (`abc1234`)\n',
    '.agents/initializers/01-core-prerequisites/plan.md': '# Этап 01\n',
    '.agents/other/01-else/plan.md': '# Другое\n',
  })

  assert.equal(loadWork(root, join(root, '.agents/initializers')).generalPlan, join(root, 'general-plan.md'))
  assert.equal(loadWork(root, join(root, '.agents/other')).generalPlan, undefined)
  assert.equal(loadWork(root, join(root, '.agents/initializers')).stages[0]?.title, 'общее')
})

test('a small work is its one plan: one stage named after the work', () => {
  const { root } = repo({ '.agents/fix/plan.md': '# Починить отчёт\n\n| ID | Что |\n| --- | --- |\n| S01 | x |\n' })
  const work = loadWork(root, join(root, '.agents/fix'))

  assert.deepEqual(work.stages.map(s => [s.id, s.name, s.title, s.status.status, s.subtasks.length]), [['', 'fix', 'Починить отчёт', 'planned', 1]])
})

test('blocks/agents --json prints the works of the repository the folder is in', () => {
  const { root } = repo({ '.agents/fix/plan.md': '# Починить\n', 'src/a.txt': '' })
  const out = execFileSync(block, ['--json', '--cwd', join(root, 'src')], { encoding: 'utf8' })

  assert.deepEqual((JSON.parse(out) as { name: string }[]).map(w => w.name), ['fix'])
  assert.deepEqual(loadWorks(root).map(w => w.name), ['fix'])
})

test('in a stage that is done, a subtask with no status of its own is done too; a cancelled one stays cancelled', () => {
  const { root } = repo({
    '.agents/w/general-plan.md': '### Этап 01. `01-a` — а\n\n**Статус:** принято\n\n### Этап 02. `02-b` — б\n\n**Статус:** в работе\n',
    '.agents/w/01-a/plan.md': '| ID | Что | Статус |\n| --- | --- | --- |\n| S01 | x | |\n| S02 | y | отменено |\n',
    '.agents/w/02-b/plan.md': '| ID | Что |\n| --- | --- |\n| S01 | x |\n',
  })
  const stages = loadWork(root, join(root, '.agents/w')).stages

  assert.deepEqual(stages.map(s => s.subtasks.map(t => t.status.status)), [['done', 'cancelled'], ['waiting']])
})
