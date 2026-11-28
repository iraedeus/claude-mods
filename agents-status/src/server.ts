// The tmux server this runs on: its events stream, as tmux-workspace writes
// it, and the panes marked as an agent's.

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

import { agentsFrom, parseRecords } from './state.ts'
import type { Agent } from './state.ts'

export function tmux(args: string[]): string {
  try {
    return execFileSync('tmux', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch {
    return ''
  }
}

/**
 * The server's events file, as the workspace bound on it says (`watch
 * --path`, plugin API 1); '' with no workspace bound there.
 */
export function streamPath(env: NodeJS.ProcessEnv = process.env): string {
  const cli = tmux(['show-options', '-g', '-v', '-q', '@ws-cli']).trim()
  if (cli === '') return ''
  try {
    return execFileSync(cli, ['watch', '--path'], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

function read(path: string): string {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return ''
  }
}

/** A pane marked as an agent's, and where it is. */
export type Place = { pane: string; session: string; window: string }

/** The panes marked as an agent's, on every session of the server. */
export function agentPanes(): Place[] {
  return tmux(['list-panes', '-a', '-F', '#{pane_id}\t#{@ws-main}\t#{session_name}\t#{window_index}'])
    .split('\n')
    .map(l => l.split('\t'))
    .filter(([id, main]) => id !== undefined && id !== '' && main === '1')
    .map(([pane = '', , session = '', window = '']) => ({ pane, session, window }))
}

/** The agents on the server now: the stream (its older part first) read against the marked panes. */
export function agentsNow(env: NodeJS.ProcessEnv = process.env): Agent[] {
  const path = streamPath(env)
  if (path === '') return []
  const records = parseRecords(`${read(`${path}.1`)}\n${read(path)}`)
  return agentsFrom(
    records,
    agentPanes().map(p => p.pane),
  )
}
