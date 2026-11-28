// agents-map's Claude Code mod: once a tmux workspace is bound on Claude Code's
// tmux server, it adds the agents-map plugin to it (`plugin add`) and hands
// over the work of .agents Claude reads or edits (`set work=…`), so the block
// shows the work the agent is busy with. Outside tmux, or with no workspace,
// it does nothing. Everything in tmux is done by the tmux-workspace command.

import type { EngineInterface, Register } from 'claude-code'

import { workOf } from './work'

type $T = EngineInterface

/** How long a session that starts waits for the workspace to bind, in 0.5 s steps. */
const JOIN_TRIES = 20

// The work of .agents last handed over, so a run of reads in it hands it once.
let lastWork = ''

/** Claude Code's tmux pane, or '' outside tmux. */
async function tmuxPane($: $T): Promise<string> {
  const res = await $.process.run(['sh', '-c', '[ -n "$TMUX" ] && printf %s "$TMUX_PANE" || true'])
  return res.stdout.trim()
}

/** The tmux-workspace command when a workspace is bound on Claude Code's tmux server (its `bind` sets @ws-cli), else ''. */
async function workspaceCli($: $T): Promise<string> {
  const res = await $.process.run(['sh', '-c', '[ -n "$TMUX" ] && tmux show-options -gqv @ws-cli || true'])
  return res.stdout.trim()
}

/**
 * Adds this plugin to the workspace's registry, from the folder Claude Code
 * keeps it in now (a new one after each update). The workspace may bind a
 * moment after this session starts, so this waits for it a while. Adding the
 * same folder again changes nothing.
 */
async function joinWorkspace($: $T): Promise<void> {
  if ((await tmuxPane($)) === '') return
  for (let i = 0; i < JOIN_TRIES; i++) {
    const cli = await workspaceCli($)
    if (cli !== '') {
      await $.process.run(['sh', cli, 'plugin', 'add', $.plugin.root], { timeoutMs: 15000 })
      return
    }
    await $.clock.sleep(500)
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    void joinWorkspace($).catch(() => undefined)
    return next(e)
  })

  // The block shows the work the agent is busy with: the one whose files in
  // .agents it read or changed last.
  on('classic.PostToolUse', { tool_name: /^(Read|Edit|Write|MultiEdit|NotebookEdit)$/ }, async ($, e, next) => {
    const result = await next(e)
    try {
      const work = workOf(e.tool_input)
      if (work !== undefined && work !== lastWork) {
        const pane = await tmuxPane($)
        const cli = pane === '' ? '' : await workspaceCli($)
        if (cli !== '') {
          const res = await $.process.run(['sh', cli, 'set', '--main', pane, '--set', `work=${work}`], { timeoutMs: 15000 })
          if (res.exitCode === 0) lastWork = work
        }
      }
    } catch {
      // The block goes by the branch then.
    }
    return result
  })
}
