import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Canvas, drawHorizontal, drawList, drawVertical } from '../src/draw.ts'
import { graph } from '../src/graph.ts'
import type { Item } from '../src/graph.ts'
import type { Status } from '../src/plans.ts'

const item = (id: string, title: string, deps: string[], status: Status = 'waiting', layer?: number, commit?: string): Item => ({
  id,
  title,
  status: commit === undefined ? { status } : { status, commit },
  deps,
  ...(layer === undefined ? {} : { layer }),
})

const plain = (c: Canvas) => c.lines(false).map(l => l.trimEnd())

const stages = graph([
  item('01', 'core-prerequisites', [], 'done', undefined, '0c5d1ef'),
  item('02', 'contracts', ['01'], 'done', undefined, 'ec41c11'),
  item('03', 'partitioners', ['02'], 'done', undefined, '4d6eccb'),
  item('04', 'component-estimation', ['01', '02'], 'done', undefined, '1871d9c'),
  item('05', 'cluster-initializer', ['02', '03', '04'], 'done', undefined, 'fdb9ab1'),
  item('06', 'wrappers', ['02', '05'], 'planned'),
  item('07', 'acceptance', ['06']),
  item('08', 'docs', ['07']),
])

const wrappers = graph([
  item('P0', 'подготовка', [], 'done'),
  item('S01', 'ScriptedInitializer', ['P0'], 'done', 1, '2b2a9b0'),
  item('S02', 'MultiStartInitializer', ['S01'], 'done', 1, '1d722f2'),
  item('S03', 'экспорт MultiStart', ['S02'], 'done', 1, '1f625b3'),
  item('S04', 'интеграционные тесты', ['S03'], 'in_progress', 1),
  item('S05', 'RefiningInitializer', ['S01', 'S02', 'S03', 'S04'], 'waiting', 2),
  item('S06', 'экспорт Refining', ['S05'], 'waiting', 2),
  item('S07', 'интеграция', ['S06'], 'waiting', 2),
  item('S08', 'композиция', ['S06'], 'waiting', 2),
  item('S09', 'мутанты, сверка с #65', ['S07', 'S08'], 'waiting', 3),
])

const commit = (n: { status: { commit?: string } }) => n.status.commit

test('the canvas: text cut at its edge, a style per cell, colours only when asked', () => {
  const c = new Canvas(8, 2)
  c.put(0, 0, '✓', 'ok')
  c.put(2, 0, 'a long text', 'dim')
  c.put(0, 1, 'abc')
  c.mark(1, 0, 8)

  assert.deepEqual(c.lines(false), ['✓ a long', 'abc     '])
  assert.match(c.lines(true)[0] ?? '', /\x1b\[0;32m✓/)
  // Marked: bold and underlined, its trailing blanks not; no background in any theme.
  assert.match(c.lines(true)[1] ?? '', /\x1b\[0;1;4mabc\x1b\[0m {5}/)
  assert.doesNotMatch(c.lines(true).join(''), /;7m/)
})

test('vertically: a level a row, side by side when parallel, forks and joins drawn, the commit of a lone node at the right', () => {
  const { canvas, at } = drawVertical(stages, 44, { meta: commit })

  assert.deepEqual(plain(canvas), [
    '✓ 01 core-prerequisites              0c5d1ef',
    '│',
    '✓ 02 contracts                       ec41c11',
    '├─────────────────────┐',
    '✓ 03 partitioners     ✓ 04 component-estim…',
    '├─────────────────────┘',
    '✓ 05 cluster-initializer             fdb9ab1',
    '│',
    '◌ 06 wrappers',
    '│',
    '○ 07 acceptance',
    '│',
    '○ 08 docs',
  ])
  assert.deepEqual(at.get('04'), { x: 22, y: 4, w: 22 })
  assert.deepEqual(at.get('06'), { x: 0, y: 8, w: 44 })
})

test('vertically with layers: a rule names each layer, and stands for the edges into it', () => {
  const { canvas } = drawVertical(wrappers, 44, { meta: commit })

  assert.deepEqual(plain(canvas), [
    '┄ слой 1 ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄',
    '✓ P0 подготовка',
    '│',
    '✓ S01 ScriptedInitializer            2b2a9b0',
    '│',
    '✓ S02 MultiStartInitializer          1d722f2',
    '│',
    '✓ S03 экспорт MultiStart             1f625b3',
    '│',
    '● S04 интеграционные тесты',
    '┄ слой 2 ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄',
    '○ S05 RefiningInitializer',
    '│',
    '○ S06 экспорт Refining',
    '├─────────────────────┐',
    '○ S07 интеграция      ○ S08 композиция',
    '┄ слой 3 ┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄',
    '○ S09 мутанты, сверка с #65',
  ])
})

test('vertically: an edge that skips levels is told after the title; a compact drawing leaves out the plain │ rows', () => {
  const g = graph([item('A', 'a', []), item('C0', 'c0', []), item('C1', 'c1', ['C0']), item('C2', 'c2', ['C1']), item('X', 'x', ['A', 'C2'])])

  assert.deepEqual(plain(drawVertical(g, 44).canvas), ['◌ A a                 ◌ C0 c0', '┌─────────────────────┘', '○ C1 c1', '│', '○ C2 c2', '│', '○ X x ← A'])
  assert.deepEqual(plain(drawVertical(stages, 44, { compact: true }).canvas).slice(0, 5), [
    '✓ 01 core-prerequisites',
    '✓ 02 contracts',
    '├─────────────────────┐',
    '✓ 03 partitioners     ✓ 04 component-estim…',
    '├─────────────────────┘',
  ])
})

test('horizontally: a level a column, parallel nodes one under the other, ─┬─▶ to forks and from joins', () => {
  const { canvas, at } = drawHorizontal(stages)

  assert.deepEqual(plain(canvas), ['✓ 01 ─▶ ✓ 02 ─┬─▶ ✓ 03 ─┬─▶ ✓ 05 ─▶ ◌ 06 ─▶ ○ 07 ─▶ ○ 08', '              └─▶ ✓ 04 ─┘'])
  assert.deepEqual(at.get('04'), { x: 18, y: 1, w: 4 })
})

test('horizontally with layers: their names above their first columns', () => {
  const { canvas, at } = drawHorizontal(wrappers)

  assert.deepEqual(plain(canvas), [
    `СЛОЙ 1 ${'┄'.repeat(33)}${' '.repeat(4)}СЛОЙ 2 ${'┄'.repeat(18)}${' '.repeat(6)}СЛОЙ 3`,
    '✓ P0 ─▶ ✓ S01 ─▶ ✓ S02 ─▶ ✓ S03 ─▶ ● S04 ─▶ ○ S05 ─▶ ○ S06 ─┬─▶ ○ S07 ─┬─▶ ○ S09',
    `${' '.repeat(60)}└─▶ ○ S08 ─┘`,
  ])
  assert.deepEqual(at.get('S05'), { x: 44, y: 1, w: 5 })
})

const pad = (left: string, right: string, width = 44) => `${left}${' '.repeat(width - Array.from(left).length - Array.from(right).length)}${right}`

test('as a list: each layer under its heading, done of all; its nodes on a guide, a row each, parallel ones bracketed, commits at the right', () => {
  const { canvas, at } = drawList(wrappers, 44, { meta: commit, layerTitle: n => (n === 2 ? 'RefiningInitializer' : undefined) })

  assert.deepEqual(plain(canvas), [
    pad('СЛОЙ 1', '● 4/5'),
    '│ ✓ P0  подготовка',
    pad('│ ✓ S01 ScriptedInitializer', '2b2a9b0'),
    pad('│ ✓ S02 MultiStartInitializer', '1d722f2'),
    pad('│ ✓ S03 экспорт MultiStart', '1f625b3'),
    '│ ● S04 интеграционные тесты',
    '',
    pad('СЛОЙ 2 · RefiningInitializer', '○ 0/4'),
    '│ ○ S05 RefiningInitializer',
    '│ ○ S06 экспорт Refining',
    '│ ┌ ○ S07 интеграция',
    '│ └ ○ S08 композиция',
    '',
    pad('СЛОЙ 3', '○ 0/1'),
    '│ ○ S09 мутанты, сверка с #65',
  ])
  assert.deepEqual(at.get('S08'), { x: 4, y: 11, w: 40 })
  assert.deepEqual(at.get('S01'), { x: 2, y: 2, w: 34 })
})

test('as a list without layers: no headings and no guide', () => {
  const g = graph([item('A', 'a', [], 'done'), item('B', 'b', ['A']), item('C', 'c', ['A'])])

  assert.deepEqual(plain(drawList(g, 30).canvas), ['✓ A a', '┌ ◌ B b', '└ ◌ C c'])
})
