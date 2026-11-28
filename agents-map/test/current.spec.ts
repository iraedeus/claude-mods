import assert from 'node:assert/strict'
import { test } from 'node:test'

import { chooseWork, currentNode, currentStage } from '../src/current.ts'
import type { State } from '../src/graph.ts'
import type { Status } from '../src/plans.ts'
import type { Stage, Work } from '../src/works.ts'

const stage = (id: string, status: Status): Stage => ({ id, name: `${id}-x`, title: 'x', status: { status }, deps: [], subtasks: [], layers: [] })
const work = (name: string, stages: Stage[] = []): Work => ({ name, dir: `/r/.agents/${name}`, stages })

const works = [work('chat-folders'), work('initializers'), work('agents-map')]

test('the work pinned by hand wins; one pinned that is gone does not', () => {
  assert.equal(chooseWork(works, { pinned: '/r/.agents/chat-folders', branch: 'iraedeus/agents-map' })?.name, 'chat-folders')
  assert.equal(chooseWork(works, { pinned: '/r/.agents/gone', branch: 'iraedeus/agents-map' })?.name, 'agents-map')
})

test('the branch names the work: whole, or by a word of four letters or more it starts with', () => {
  assert.equal(chooseWork(works, { branch: 'iraedeus/agents-map' })?.name, 'agents-map')
  assert.equal(chooseWork(works, { branch: 'iraedeus/init-06-L1-multi-start' })?.name, 'initializers')
  assert.equal(chooseWork(works, { branch: 'feature/chat' })?.name, 'chat-folders')
})

test('with no branch to go by, the work whose plans changed last; with nothing, the first', () => {
  const changed = { 'chat-folders': 5, initializers: 9, 'agents-map': 7 } as Record<string, number>
  assert.equal(chooseWork(works, { branch: 'main', changed: w => changed[w.name] ?? 0 })?.name, 'initializers')
  assert.equal(chooseWork(works, {})?.name, 'chat-folders')
  assert.equal(chooseWork([], {}), undefined)
})

test('the current stage: the first in progress, else the first not done, else the last', () => {
  assert.equal(currentStage(work('w', [stage('01', 'done'), stage('02', 'planned'), stage('03', 'in_progress')]))?.id, '03')
  assert.equal(currentStage(work('w', [stage('01', 'done'), stage('02', 'cancelled'), stage('03', 'waiting')]))?.id, '03')
  assert.equal(currentStage(work('w', [stage('01', 'done'), stage('02', 'done')]))?.id, '02')
  assert.equal(currentStage(work('w')), undefined)
})

test('the current node: the first in progress, else the first ready, else the first waiting, else the last', () => {
  const nodes = (...states: State[]) => states.map((state, i) => ({ id: `S0${i + 1}`, state }))

  assert.equal(currentNode(nodes('done', 'ready', 'in_progress'))?.id, 'S03')
  assert.equal(currentNode(nodes('done', 'waiting', 'ready'))?.id, 'S03')
  assert.equal(currentNode(nodes('done', 'cancelled', 'waiting'))?.id, 'S03')
  assert.equal(currentNode(nodes('done', 'done'))?.id, 'S02')
  assert.equal(currentNode([]), undefined)
})

test('the work the agent handed over comes after the pinned one and before the branch; one that is no work is passed over', () => {
  assert.equal(chooseWork(works, { agent: '/r/.agents/initializers', branch: 'iraedeus/agents-map' })?.name, 'initializers')
  assert.equal(chooseWork(works, { pinned: '/r/.agents/chat-folders', agent: '/r/.agents/initializers' })?.name, 'chat-folders')
  assert.equal(chooseWork(works, { agent: '/r/.agents/skills', branch: 'iraedeus/agents-map' })?.name, 'agents-map')
})
