import assert from 'node:assert/strict'
import { test } from 'node:test'

import { parseDeps, parseGeneralPlan, parseStagePlan, parseStatus } from '../src/plans.ts'

test('a status of the skills\' format: its word, and the commit in backquotes', () => {
  assert.deepEqual(parseStatus('ожидает'), { status: 'waiting' })
  assert.deepEqual(parseStatus('план'), { status: 'planned' })
  assert.deepEqual(parseStatus('спека'), { status: 'spec' })
  assert.deepEqual(parseStatus('в работе'), { status: 'in_progress' })
  assert.deepEqual(parseStatus('принято `0c5d1ef` — PR #68 влит'), { status: 'done', commit: '0c5d1ef' })
  assert.deepEqual(parseStatus('принято — правки в `~/.claude/skills`, вне git'), { status: 'done' })
  assert.deepEqual(parseStatus('отменено — не понадобилось'), { status: 'cancelled' })
})

test('the word of the format wins over the words of its comment', () => {
  assert.deepEqual(parseStatus('в работе — S02 уже принят и влит'), { status: 'in_progress' })
  assert.deepEqual(parseStatus('ожидает — после выполнения этапа 03'), { status: 'waiting' })
})

test('a status written before the format: told by its words', () => {
  assert.deepEqual(
    parseStatus('выполнен 2026-11-26, PR #68 влит в базовую ветку (`0c5d1ef`). Расхождения с дизайном — в «Расхождениях».'),
    { status: 'done', commit: '0c5d1ef' },
  )
  assert.deepEqual(parseStatus('Принято и закоммичено в `629f9bd`. Отступление исполнителя: …'), { status: 'done', commit: '629f9bd' })
  assert.deepEqual(parseStatus('Закоммичено в `2d6d864`. Выполнен по плану ревьюера.'), { status: 'done', commit: '2d6d864' })
  assert.deepEqual(parseStatus('согласован владельцем 2026-11-26, вопросы 1–7 закрыты. Слой 1 в работе.'), { status: 'in_progress' })
  assert.deepEqual(parseStatus('согласован владельцем 2026-11-27. Следующий шаг — спеки слоя 1 (`specs/layer-1.md`).'), { status: 'planned' })
  assert.deepEqual(parseStatus('Отменён: владелец решил иначе.'), { status: 'cancelled' })
})

test('no status, or one with no known word, is waiting; a backquoted word that is no hash is no commit', () => {
  assert.deepEqual(parseStatus(''), { status: 'waiting' })
  assert.deepEqual(parseStatus('что-то своё про `general-plan.md`'), { status: 'waiting' })
  assert.deepEqual(parseStatus('принято `deadbeefz`'), { status: 'done' })
})

test('dependencies: none, a list, a range, a layer', () => {
  const none = { ids: [], layers: [] }
  for (const t of ['—', '-', '', 'нет', 'Нет.']) assert.deepEqual(parseDeps(t), none, t)
  assert.deepEqual(parseDeps('S01'), { ids: ['S01'], layers: [] })
  assert.deepEqual(parseDeps('S01, S03'), { ids: ['S01', 'S03'], layers: [] })
  assert.deepEqual(parseDeps('P0'), { ids: ['P0'], layers: [] })
  assert.deepEqual(parseDeps('S01–S04'), { ids: ['S01', 'S02', 'S03', 'S04'], layers: [] })
  assert.deepEqual(parseDeps('S08-S10, P0'), { ids: ['S08', 'S09', 'S10', 'P0'], layers: [] })
  assert.deepEqual(parseDeps('слой 1'), { ids: [], layers: [1] })
  assert.deepEqual(parseDeps('слой 1, S07'), { ids: ['S07'], layers: [1] })
})

test('dependencies of stages are their numbers', () => {
  assert.deepEqual(parseDeps('01, 02'), { ids: ['01', '02'], layers: [] })
  assert.deepEqual(parseDeps('01–03'), { ids: ['01', '02', '03'], layers: [] })
})

test('dependencies written before the format: the ids of the first sentence, hashes left out', () => {
  assert.deepEqual(parseDeps('S04. Файлы `components/sidebar.tsx`, `tests/S09.test.tsx`.'), { ids: ['S04'], layers: [] })
  assert.deepEqual(parseDeps('Принятый S02. Файлы `components/sidebar.tsx`.'), { ids: ['S02'], layers: [] })
  assert.deepEqual(parseDeps('S05 и исправление `5123ecf`. Файлы S06.'), { ids: ['S05'], layers: [] })
  assert.deepEqual(parseDeps('S01, S01'), { ids: ['S01'], layers: [] })
})

const generalPlan = `# Общий план: блок \`agents-map\`

**Статус:** согласован владельцем 2026-11-28.

## Этапы

### Этап 01. \`01-skill-format\` — формат в скиллах

**Статус:** принято — вне git
**Зависит:** —

- **Цель:** скиллы пишут статусы одинаково.

### Этап 02. \`02-parser\` — разбор \`.agents\`

**Статус:** в работе
**Зависит:** 01

### Этап 03. \`03-graph\` — граф

**Статус:** ожидает
**Зависит:** 02

### Этап 04. \`04-docked\` — панель

**Статус:** ожидает
**Зависит:** 02, 03
`

test('the general plan: each stage with its number, folder, title, status, dependencies and line', () => {
  const plan = parseGeneralPlan(generalPlan)

  assert.equal(plan.title, 'Общий план: блок agents-map')
  assert.deepEqual(plan.stages, [
    { id: '01', name: '01-skill-format', title: 'формат в скиллах', line: 7, status: { status: 'done' }, deps: [] },
    { id: '02', name: '02-parser', title: 'разбор .agents', line: 14, status: { status: 'in_progress' }, deps: ['01'] },
    { id: '03', name: '03-graph', title: 'граф', line: 19, status: { status: 'waiting' }, deps: ['02'] },
    { id: '04', name: '04-docked', title: 'панель', line: 24, status: { status: 'waiting' }, deps: ['02', '03'] },
  ])
})

const oldGeneralPlan = `# Общий план: первая версия модуля \`initializers\`

**Статус:** согласован (решения владельца — в конце).

## Этапы

Зависимости: \`01 → 02 → {03, 04} → 05\`. Этапы 03 и 04 друг от друга не зависят.

### Этап 01. \`01-core-prerequisites\` — общие функции в \`core\`

- **Статус:** выполнен 2026-11-26, PR #68 влит в базовую ветку (\`0c5d1ef\`).
- **Цель:** четыре функции в \`core\`.

### Этап 02. \`02-contracts\` — ошибки и абстракции

- **Статус:** выполнен 2026-11-26, PR #69 и #70 влиты (\`ec41c11\`).

### Этап 03. \`03-partitioners\` — способы разбиения

### Этап 04. \`04-component-estimation\` — оценка пары

### Этап 05. \`05-cluster-initializer\` — сопоставители
`

test('a general plan from before the format: statuses in list items, dependencies in one line of arrows', () => {
  const stages = parseGeneralPlan(oldGeneralPlan).stages

  assert.deepEqual(stages.map(s => [s.id, s.status, s.deps]), [
    ['01', { status: 'done', commit: '0c5d1ef' }, []],
    ['02', { status: 'done', commit: 'ec41c11' }, ['01']],
    ['03', undefined, ['02']],
    ['04', undefined, ['02']],
    ['05', undefined, ['03', '04']],
  ])
  assert.equal(stages[0]?.title, 'общие функции в core')
})

test('stages with no dependencies written follow one another; a stage without a folder name has none', () => {
  const stages = parseGeneralPlan('## Этап 1 — первый\n\n## Этап 2. Второй\n\n**Статус:** план\n\n## Этап 3. `03-third` — третий\n').stages

  assert.deepEqual(stages.map(s => [s.id, s.name, s.title, s.deps, s.status?.status]), [
    ['01', undefined, 'первый', [], undefined],
    ['02', undefined, 'Второй', ['01'], 'planned'],
    ['03', '03-third', 'третий', ['02'], undefined],
  ])
})

test('a plan with no stages has none', () => {
  assert.deepEqual(parseGeneralPlan('# План\n\nТекст.\n').stages, [])
})

test('a stage ends at a heading of its level; what follows is not its, and its dependencies stay as written', () => {
  const stages = parseGeneralPlan('### Этап 01. `01-a` — а\n**Зависит:** —\n\n### Этап 02. `02-b` — б\n**Зависит:** —\n\n## Решения владельца\n\n**Статус:** чужой\n\n### Этап 03. `03-c` — в\n').stages

  assert.deepEqual(stages.map(s => [s.id, s.deps, s.status]), [['01', [], undefined], ['02', [], undefined], ['03', ['02'], undefined]])
})

const stagePlan = `# Этап 01 \`01-message\`: отдельный модуль отчёта

**Статус:** в работе

## Подзадачи

| ID  | Что                             | Файлы                     | Зависит  | Статус            |
| --- | ------------------------------- | ------------------------- | -------- | ----------------- |
| S01 | Модель значений отчёта          | \`reporting/values.py\`     | —        | принято \`3f1a2c9\` |
| S02 | Формирование \`a|b\` сообщения    | reporting/message.py      | S01      | в работе          |
| S03 | Проверка сообщения по значениям | reporting/verification.py | S01      | спека             |
| S04 | Подключение в сценарий выпуска  | release.py                | слой 2   | ожидает           |

**Слой 1:** S01
**Слой 2:** S02, S03 — разные файлы, в отличие от S04
**Слой 3:** S04
`

test('a stage plan of the format: the table of subtasks, the layers, the status of the plan', () => {
  const plan = parseStagePlan(stagePlan)

  assert.equal(plan.title, 'Этап 01 01-message: отдельный модуль отчёта')
  assert.deepEqual(plan.status, { status: 'in_progress' })
  assert.deepEqual(plan.subtasks, [
    { id: 'S01', title: 'Модель значений отчёта', line: 9, status: { status: 'done', commit: '3f1a2c9' }, deps: [] },
    { id: 'S02', title: 'Формирование a|b сообщения', line: 10, status: { status: 'in_progress' }, deps: ['S01'] },
    { id: 'S03', title: 'Проверка сообщения по значениям', line: 11, status: { status: 'spec' }, deps: ['S01'] },
    { id: 'S04', title: 'Подключение в сценарий выпуска', line: 12, status: { status: 'waiting' }, deps: ['S02', 'S03'] },
  ])
  assert.deepEqual(plan.layers, [{ n: 1, ids: ['S01'] }, { n: 2, ids: ['S02', 'S03'], title: 'разные файлы, в отличие от S04' }, { n: 3, ids: ['S04'] }])
})

const oldTablePlan = `# Этап 06 \`06-wrappers\`

**Статус:** согласован владельцем 2026-11-28. Следующий шаг — P0.

## Подзадачи

| Id | Что | Файлы | Зависит от | Кто |
| --- | --- | --- | --- | --- |
| P0 | Подготовка | \`.agents/\` | — | оркестратор |
| S01 | Общий дубль \`ScriptedInitializer\` | \`tests/mocks/initializers.py\` | P0 | оркестратор |
| S02 | \`MultiStartInitializer\` с unit-тестами | \`multi_start.py\` | S01 | исполнитель |
| S03 | \`RefiningInitializer\` | \`refining.py\` | слой 1 | исполнитель |
| S04 | Сверка этапа с #65 | тесты S02, S03 | S01–S03 | оркестратор |

## Граф и слои

- **Слой 1 — \`MultiStartInitializer\`.** S01 (оркестратор), S02 (исполнитель), прогон \`mutmut\`.
- **Слой 2 — \`RefiningInitializer\`.** Начинается после слоя 1: S03, затем снова как S01 — ничего.
- **Слой 3 — мутации.** S04. Если после слоёв 1 и 2 выживших нет, слой сливается со слоем 2.

### S02, \`tests/unit/test_multi_start.py\`

| R1 | случай |
`

test('a stage plan from before the format: no status column, layers told in prose, the first layer naming a subtask has it', () => {
  const plan = parseStagePlan(oldTablePlan)

  assert.deepEqual(plan.status, { status: 'planned' })
  assert.deepEqual(plan.subtasks.map(s => [s.id, s.title, s.status.status, s.deps]), [
    ['P0', 'Подготовка', 'waiting', []],
    ['S01', 'Общий дубль ScriptedInitializer', 'waiting', ['P0']],
    ['S02', 'MultiStartInitializer с unit-тестами', 'waiting', ['S01']],
    ['S03', 'RefiningInitializer', 'waiting', ['S01', 'S02']],
    ['S04', 'Сверка этапа с #65', 'waiting', ['S01', 'S02', 'S03']],
  ])
  assert.deepEqual(plan.layers, [
    { n: 1, ids: ['S01', 'S02'], title: 'MultiStartInitializer' },
    { n: 2, ids: ['S03'], title: 'RefiningInitializer' },
    { n: 3, ids: ['S04'], title: 'мутации' },
  ])
})

const sectionsPlan = `# Папки чатов. Этап 2

## S03. Показать дерево

**Статус.** Принято и закоммичено в \`629f9bd\`. Отступление исполнителя.

**Зависимости.** Принятый S02. Файлы \`components/sidebar.tsx\`.

### Подробности S03

**Статус:** не этот

## S04. Создать папку

**Статус.** Принято и закоммичено в \`ff14286\`.

**Зависимости.** S03. Файлы \`components/sidebar.tsx\`.

## R01. Рефакторинг кода ветки

**Зависимости.** S04 и исправление \`5123ecf\`.

## Зависимости и слои

1. **Слой 1, S03.** Дерево, поиск. Ревью, PDF-карта.
2. **Слой 2, S04.** Создание и перенос.
`

test('a stage plan of sections: a heading per subtask with its status and dependencies; ids of other stages left out', () => {
  const plan = parseStagePlan(sectionsPlan)

  assert.equal(plan.status, undefined)
  assert.deepEqual(plan.subtasks, [
    { id: 'S03', title: 'Показать дерево', line: 3, status: { status: 'done', commit: '629f9bd' }, deps: [] },
    { id: 'S04', title: 'Создать папку', line: 13, status: { status: 'done', commit: 'ff14286' }, deps: ['S03'] },
    { id: 'R01', title: 'Рефакторинг кода ветки', line: 19, status: { status: 'waiting' }, deps: ['S04'] },
  ])
  assert.deepEqual(plan.layers, [{ n: 1, ids: ['S03'] }, { n: 2, ids: ['S04'] }])
})

test('a plan with no subtasks has none, and no layers', () => {
  assert.deepEqual(parseStagePlan('# План\n\nТекст про S01.\n'), { title: 'План', subtasks: [], layers: [] })
})
