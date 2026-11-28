# agents-status

A [tmux-workspace](https://github.com/iraedeus/tmux-workspace/blob/main/tmux-workspace/README.md) plugin: the agents on the tmux
server and how each stands, without taking room on the screen.

- **In the border.** Each agent's pane says, at the right of its top border,
  which other agents work (◐) or wait for you (●): `codex ◐ · agy ●`. Agents
  only attached say nothing; with none working or waiting, the border is as
  it was. Two agents of one kind are told apart by their project
  (`codex:pysatl`).
- **The list.** `j` (`Alt+Shift+J`, or `prefix W` then `j`) opens every agent
  on the server over everything: how it stands, its project and branch, and
  how long it has waited. The one that waits longest comes first. `↑↓` pick,
  `⏎` goes to it (its session, window and pane) and closes the list, `n` asks
  for a branch and starts the picked agent on it in a worktree of its own
  (`tmux-workspace spawn`), `q` or `Esc` closes it.

## Install

In Claude Code, with the `claude-mods` marketplace added (`/plugin marketplace add iraedeus/claude-mods`):

```
/plugin install agents-status@claude-mods
```

Its mod adds the plugin to the workspace when a session starts in tmux.
Without Claude Code, once:

```sh
tmux-workspace plugin add ~/Projects/claude-mods/agents-status
```

## How it knows

The adapters tell the workspace when an agent is attached and detached, when
a turn starts (`turn.start`) and ends (`turn.end`), and when the agent asks
you something (`agent.ask`); the workspace writes it down per tmux server.
The plugin's hook (`[[hook]]` in `workspace.toml`) runs after each of these:
it reads what was written, keeps the panes still marked as an agent's, and
puts each one's word in its pane option `@ws-badge`, which the workspace
shows in the border.

| Mark | Means | From |
|---|---|---|
| ○ | attached, no turn on | `attach`, or a turn cut short |
| ◐ | working on a turn | `turn.start` |
| ● | waiting for you | `turn.end`, `agent.ask` |

## What it runs

- **tmux:** `display-message` and `list-panes` to find the server and the
  agents' panes, `set-option -p` for `@ws-badge`; from the list,
  `switch-client`, `select-window` and `select-pane` to go to an agent;
  `tmux-workspace spawn <branch> --pane <agent>` for `n`.
- **git, read-only:** `symbolic-ref` in each agent's folder, for its branch.
- **The Claude Code mod:** `tmux-workspace plugin add <its folder>` when a
  session starts, only when a workspace is bound on that tmux server
  (`@ws-cli`).
- **Files:** it reads the workspace's events file
  (`~/.local/state/tmux-workspace/events/`); it writes none.
- **Network:** none.

## Develop

```
npm test                  # the badges and the list, with the workspace on a real tmux
claude plugin test .      # the mod
```
