// The word on an agent's pane (@ws-badge): the other agents that work or wait
// for you, short. Pure.

import { basename } from 'node:path'

import type { Agent, AgentState } from './state.ts'

/** The mark of each state; `here` has none, the badge leaves it out. */
export const MARK: Record<AgentState, string> = { here: '○', working: '◐', waiting: '●' }

/** The terminal colour each mark takes, by the terminal's own palette. */
const COLOUR: Record<AgentState, string> = { here: 'default', working: 'blue', waiting: 'yellow' }

/** An agent's short name: claude for claude-code, agy for antigravity. */
export function shortName(agent: string): string {
  return { 'claude-code': 'claude', antigravity: 'agy' }[agent] ?? (agent || 'agent')
}

/** Its name, and its project too when another agent of its kind is there. */
export function label(a: Agent, all: readonly Agent[]): string {
  const name = shortName(a.agent)
  const twins = all.filter(b => shortName(b.agent) === name)
  return twins.length > 1 ? `${name}:${basename(a.cwd)}` : name
}

/** The badge for the pane `self`: the others working or waiting, `·` apart; '' when none. */
export function badgeFor(all: readonly Agent[], self: string, colour: boolean): string {
  return all
    .filter(a => a.pane !== self && a.state !== 'here')
    .map(a => `${label(a, all)} ${colour ? `#[fg=${COLOUR[a.state]}]${MARK[a.state]}#[default]` : MARK[a.state]}`)
    .join(' · ')
}

/** How long since `since`, in a word: now, 2m, 2h, 3d. */
export function waited(since: number, now: number): string {
  const s = Math.max(0, Math.floor((now - since) / 1000))
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  return `${Math.floor(s / 86400)}d`
}

/** `line` cut to `columns` visible cells: its colour codes kept, and taking none. */
export function fit(line: string, columns: number): string {
  let out = ''
  let seen = 0
  for (const part of line.split(/(\x1b\[[0-9;]*m)/)) {
    if (part.startsWith('\x1b[')) {
      out += part
      continue
    }
    const room = columns - seen
    if (room <= 0) continue
    out += part.slice(0, room)
    seen += Math.min(part.length, room)
  }
  return out
}
