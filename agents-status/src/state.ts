// How each agent on a tmux server stands, from the workspace's events stream
// (tmux-workspace watch): attached, working on a turn, or waiting for you
// since its turn ended or it asked for something. Pure.

/** A record of the stream, as far as this reads it. */
export type StreamRecord = { kind: string; name?: string; main: string; vars: Record<string, string>; at: number }

/** here: attached, no turn yet or the last one cut short; working: on a turn; waiting: for you. */
export type AgentState = 'here' | 'working' | 'waiting'

export type Agent = {
  /** Its tmux pane. */
  pane: string
  /** Which agent: claude-code, codex, antigravity, … ('' when it did not say). */
  agent: string
  /** The folder it works in. */
  cwd: string
  state: AgentState
  /** Since when it stands so, in ms. */
  since: number
}

/** The records in a stream's text, a JSON line each; a line that is no record is passed over. */
export function parseRecords(text: string): StreamRecord[] {
  const out: StreamRecord[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const r = JSON.parse(line) as Partial<StreamRecord>
      if (typeof r.kind === 'string' && typeof r.main === 'string' && typeof r.at === 'number') {
        out.push({ kind: r.kind, main: r.main, at: r.at, vars: typeof r.vars === 'object' && r.vars !== null ? r.vars : {}, ...(typeof r.name === 'string' ? { name: r.name } : {}) })
      }
    } catch {
      // Not a record.
    }
  }
  return out
}

/**
 * The agents of the panes still marked as an agent's (`live`), in the order
 * they were attached: a pane the stream says nothing of, or whose detach it
 * missed, is left out or taken away by `live`.
 */
export function agentsFrom(records: readonly StreamRecord[], live: readonly string[]): Agent[] {
  const byPane = new Map<string, Agent>()
  for (const r of records) {
    if (r.kind === 'attach') {
      byPane.delete(r.main)
      byPane.set(r.main, { pane: r.main, agent: r.vars.agent ?? '', cwd: r.vars.cwd ?? '', state: 'here', since: r.at })
      continue
    }
    if (r.kind === 'detach') {
      byPane.delete(r.main)
      continue
    }
    const a = byPane.get(r.main)
    if (a === undefined || r.kind !== 'event') continue
    if (r.name === 'turn.start') Object.assign(a, { state: 'working', since: r.at })
    else if (r.name === 'turn.end' || r.name === 'agent.ask') Object.assign(a, { state: 'waiting', since: r.at })
  }
  return [...byPane.values()].filter(a => live.includes(a.pane))
}
