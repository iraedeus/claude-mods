import assert from 'node:assert/strict'
import { test } from 'node:test'

import { badgeFor, fit, waited } from '../src/badge.ts'
import { agentsFrom, parseRecords } from '../src/state.ts'
import type { Agent } from '../src/state.ts'

const at = (s: number) => 1_000_000 + s * 1000
const line = (r: object) => JSON.stringify({ v: 1, vars: {}, ...r })

const STREAM = [
  line({ kind: 'attach', main: '%1', vars: { agent: 'claude-code', cwd: '/p/claude-mods' }, at: at(0) }),
  line({ kind: 'attach', main: '%2', vars: { agent: 'codex', cwd: '/p/pysatl' }, at: at(1) }),
  line({ kind: 'attach', main: '%3', vars: { agent: 'antigravity', cwd: '/p/diploma' }, at: at(2) }),
  line({ kind: 'event', name: 'turn.start', main: '%2', at: at(10) }),
  line({ kind: 'event', name: 'turn.start', main: '%3', at: at(11) }),
  line({ kind: 'event', name: 'git.change', main: '%3', at: at(12) }),
  line({ kind: 'event', name: 'turn.end', main: '%3', at: at(20) }),
  'not json',
  line({ kind: 'set', main: '%1', vars: { work: '/w' }, at: at(21) }),
].join('\n')

test('the stream gives each attached agent: who, where, and how it stands', () => {
  const agents = agentsFrom(parseRecords(STREAM), ['%1', '%2', '%3'])
  assert.deepEqual(
    agents.map(a => [a.pane, a.agent, a.cwd, a.state, a.since]),
    [
      ['%1', 'claude-code', '/p/claude-mods', 'here', at(0)],
      ['%2', 'codex', '/p/pysatl', 'working', at(10)],
      ['%3', 'antigravity', '/p/diploma', 'waiting', at(20)],
    ],
  )
})

test('a permission asked is waiting; a new turn is working again; detach takes the agent away', () => {
  const more = [
    STREAM,
    line({ kind: 'event', name: 'agent.ask', main: '%2', at: at(30) }),
    line({ kind: 'event', name: 'turn.start', main: '%3', at: at(31) }),
    line({ kind: 'detach', main: '%1', at: at(32) }),
  ].join('\n')
  const agents = agentsFrom(parseRecords(more), ['%1', '%2', '%3'])
  assert.deepEqual(agents.map(a => [a.pane, a.state, a.since]), [['%2', 'waiting', at(30)], ['%3', 'working', at(31)]])
})

test('only the panes still marked count: an agent whose detach the stream missed is gone', () => {
  assert.deepEqual(agentsFrom(parseRecords(STREAM), ['%2']).map(a => a.pane), ['%2'])
})

test('a pane attached again starts over', () => {
  const again = [STREAM, line({ kind: 'detach', main: '%3', at: at(40) }), line({ kind: 'attach', main: '%3', vars: { agent: 'codex', cwd: '/p/x' }, at: at(41) })].join('\n')
  const a = agentsFrom(parseRecords(again), ['%3'])[0]
  assert.deepEqual([a?.agent, a?.cwd, a?.state], ['codex', '/p/x', 'here'])
})

const agent = (pane: string, name: string, cwd: string, state: Agent['state'], since = at(0)): Agent => ({ pane, agent: name, cwd, state, since })

test('the badge names the other agents that work or wait for you, not the pane it is on, nor those only here', () => {
  const all = [agent('%1', 'claude-code', '/p/a', 'here'), agent('%2', 'codex', '/p/b', 'working'), agent('%3', 'antigravity', '/p/c', 'waiting')]
  assert.equal(badgeFor(all, '%1', false), 'codex ◐ · agy ●')
  assert.equal(badgeFor(all, '%2', false), 'agy ●')
  assert.equal(badgeFor([agent('%1', 'claude-code', '/p/a', 'here')], '%1', false), '')
})

test('two agents of one kind are told apart by their project; with colour, the marks are coloured', () => {
  const all = [agent('%1', 'codex', '/p/pysatl', 'waiting'), agent('%2', 'codex', '/p/diploma', 'working'), agent('%3', 'claude-code', '/p/x', 'here')]
  assert.equal(badgeFor(all, '%3', false), 'codex:pysatl ● · codex:diploma ◐')
  assert.equal(badgeFor(all, '%1', true), 'codex:diploma #[fg=blue]◐#[default]')
})

test('how long an agent has waited, in a word', () => {
  assert.equal(waited(at(0), at(30)), 'now')
  assert.equal(waited(at(0), at(150)), '2m')
  assert.equal(waited(at(0), at(7300)), '2h')
})

test('fit cuts a line at its visible width: colour codes take no column', () => {
  const line = ` \x1b[33m●\x1b[0m claude  shop (chore/gitignore)       waits for you  now`
  assert.equal(fit(line, 80), line)
  assert.equal(fit(line, 6), ` \x1b[33m●\x1b[0m cla`)
})
