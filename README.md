# claude-mods

Plugins for [tmux-workspace](https://github.com/iraedeus/tmux-workspace), the
blocks around a coding agent in tmux, and for Claude Code. They are the ones I
use myself, and examples of what a plugin can be. They are not part of
tmux-workspace's releases, and come with no promise of compatibility: each
says which plugin API it is written for (`api` in its `workspace.toml`), and
tmux-workspace leaves out one it does not speak.

| Plugin | What |
|---|---|
| [`git-map/`](git-map/README.md) | the git graph: a block of the workspace, or a floating window and a mini-map of its own in Claude Code |
| [`agents-status/`](agents-status/README.md) | the agents on the tmux server: a word in each agent's border on the others that work or wait, and a list to go to one |
| [`agents-map/`](agents-map/README.md) | the works planned in `.agents` by the `stage-pipeline` skills, their stages and subtasks |

## Install

tmux-workspace first ([its README](https://github.com/iraedeus/tmux-workspace)).
Then, in Claude Code:

```
/plugin marketplace add iraedeus/claude-mods
/plugin install git-map@claude-mods
/plugin install agents-status@claude-mods
```

Each one's Claude Code mod adds its block to the workspace as a session starts
in tmux. Without Claude Code, from a clone:

```sh
git clone https://github.com/iraedeus/claude-mods.git ~/Projects/claude-mods
tmux-workspace plugin add ~/Projects/claude-mods/git-map
tmux-workspace plugin add ~/Projects/claude-mods/agents-status
```

How to write one of your own: [plugins.md](https://github.com/iraedeus/tmux-workspace/blob/main/tmux-workspace/docs/plugins.md).

## Develop

```sh
cd agents-map && npm test       # its block, against a real tmux
cd agents-status && npm test    # with the workspace, on a real tmux
claude plugin test git-map      # the mods, with Claude Code
claude plugin validate .
```

agents-status's test runs tmux-workspace from a clone beside this one
(`../tmux-workspace`), or from `TMUX_WORKSPACE_CLI`. Needs tmux 3.8 or newer
and Node.js 22.6 or newer.

## License

MIT
