import assert from 'node:assert/strict'
import { test } from 'node:test'

import { graph } from '../src/graph.ts'
import type { Item } from '../src/graph.ts'
import type { Status } from '../src/plans.ts'

const item = (id: string, deps: string[], status: Status = 'waiting', layer?: number): Item => ({
  id,
  title: id,
  status: { status },
  deps,
  ...(layer === undefined ? {} : { layer }),
})

// The stages of pysatl-mpest's initializers: 03 and 04 side by side.
const stages = [
  item('01', [], 'done'),
  item('02', ['01'], 'done'),
  item('03', ['02'], 'done'),
  item('04', ['01', '02'], 'done'),
  item('05', ['02', '03', '04'], 'done'),
  item('06', ['02', '05'], 'planned'),
  item('07', ['06']),
  item('08', ['07']),
]

// Its stage 06: P0 in no layer, two layers of four, one of one.
const wrappers = [
  item('P0', [], 'done'),
  item('S01', ['P0'], 'done', 1),
  item('S02', ['S01'], 'done', 1),
  item('S03', ['S02'], 'done', 1),
  item('S04', ['S03'], 'in_progress', 1),
  item('S05', ['S01', 'S02', 'S03', 'S04'], 'waiting', 2),
  item('S06', ['S05'], 'waiting', 2),
  item('S07', ['S06'], 'waiting', 2),
  item('S08', ['S06'], 'waiting', 2),
  item('S09', ['S01', 'S02', 'S03', 'S04', 'S05', 'S06', 'S07', 'S08'], 'waiting', 3),
]

test('a node keeps only the dependencies that no other of its dependencies brings', () => {
  const g = graph(wrappers)
  const parents = Object.fromEntries(g.nodes.map(n => [n.id, n.parents]))

  assert.deepEqual(parents, { P0: [], S01: ['P0'], S02: ['S01'], S03: ['S02'], S04: ['S03'], S05: ['S04'], S06: ['S05'], S07: ['S06'], S08: ['S06'], S09: ['S07', 'S08'] })
  assert.deepEqual(graph(stages).nodes.find(n => n.id === '05')?.parents, ['03', '04'])
})

test('a node is done, in progress, cancelled, ready when what it depends on is done or cancelled, or else waiting', () => {
  const states = (items: Item[]) => Object.fromEntries(graph(items).nodes.map(n => [n.id, n.state]))

  assert.deepEqual(states(stages), { '01': 'done', '02': 'done', '03': 'done', '04': 'done', '05': 'done', '06': 'ready', '07': 'waiting', '08': 'waiting' })
  assert.deepEqual(states([item('A', [], 'cancelled'), item('B', ['A'], 'spec'), item('C', ['B'], 'in_progress'), item('D', ['C'])]), {
    A: 'cancelled',
    B: 'ready',
    C: 'in_progress',
    D: 'waiting',
  })
})

test('the level of a node is its longest way from the start; nodes of one level are side by side, in the order given', () => {
  const g = graph(stages)

  assert.deepEqual(g.levels.map(l => l.map(n => n.id)), [['01'], ['02'], ['03', '04'], ['05'], ['06'], ['07'], ['08']])
})

test('a layer starts below the whole layer before it; a node in no layer goes to the layer of its dependencies, or the first', () => {
  const g = graph(wrappers)

  assert.deepEqual(g.levels.map(l => l.map(n => n.id)), [['P0'], ['S01'], ['S02'], ['S03'], ['S04'], ['S05'], ['S06'], ['S07', 'S08'], ['S09']])
  assert.deepEqual(g.nodes.map(n => n.layer), [1, 1, 1, 1, 1, 2, 2, 2, 2, 3])
  const parallel = graph([item('A', [], 'waiting', 1), item('B', [], 'waiting', 2), item('C', ['B'], 'waiting', 1)])
  assert.deepEqual(parallel.levels.map(l => l.map(n => n.id)), [['A'], ['B'], ['C']])
})

test('without layers there are no barriers; dependencies on unknown nodes are left out; a cycle does not hang', () => {
  assert.deepEqual(graph([item('A', []), item('B', ['X'])]).levels.map(l => l.map(n => n.id)), [['A', 'B']])
  assert.deepEqual(graph([item('A', ['B']), item('B', ['A'])]).nodes.map(n => n.id), ['A', 'B'])
  assert.equal(graph([]).levels.length, 0)
})
