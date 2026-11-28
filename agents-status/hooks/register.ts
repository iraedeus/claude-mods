// agents-status's Claude Code mod: once a tmux workspace is bound on Claude
// Code's tmux server, it adds the agents-status plugin to it (`plugin add`)
// from the folder Claude Code keeps it in now. The plugin's hook does the
// rest; outside tmux, or with no workspace, this does nothing.

import type { EngineInterface, Register } from 'claude-code'

type $T = EngineInterface

/** How long a session that starts waits for the workspace to bind, in 0.5 s steps. */
const JOIN_TRIES = 20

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

/** Adds this plugin to the workspace's registry; waits a while for the workspace to bind. Adding the same folder again changes nothing. */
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
}
