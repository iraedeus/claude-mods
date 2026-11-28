# agents-map

A [tmux-workspace](https://github.com/iraedeus/tmux-workspace/blob/main/tmux-workspace/README.md) block: the works planned in the
repository's `.agents`, as the `stage-pipeline` skills keep them. The general
plan's stages, a level a row, and the subtasks of one stage, layer by layer.
✓ done, ● in progress, ◌ ready (all it depends on is done), ○ waiting, ✗
cancelled; a stage or subtask that is done shows its commit. An edge is drawn
only where no other path already gives it.

## Install

In Claude Code, with the `claude-mods` marketplace added (`/plugin marketplace add iraedeus/claude-mods`):

```
/plugin install agents-map@claude-mods
```

Its mod adds the plugin to the workspace when a session starts in tmux, and
hands over the work Claude is busy with (below). Without Claude Code, once:

```sh
tmux-workspace plugin add ~/Projects/claude-mods/agents-map
```

## Use

`a` shows it in a strip on the left: each layer of the stage under its
heading (its title from the plan, done of all), its subtasks a row each on a
guide, parallel ones bracketed. ↑↓ walk the graph the cursor is in; → goes
into the subtasks of the stage on the cursor, ← back to the stages. `enter`
shows the plan rendered in Typora (or `$AGENTS_MAP_VIEWER`, given the file),
`e` edits it at the node's line in `$EDITOR` in a popup, `s` shows the spec
of the subtask's layer, `f` floats the block (both graphs across, ←→ the
subtasks, ↑↓ the stages) or docks it, `w` picks another work, `q` closes it.
The cursor is bold and underlined, with no background, so it reads in any
theme. With the mouse, a click puts the cursor on a stage or a subtask (or a
work in the list), a double click shows its plan as `enter` does (or pins the
work), and the wheel walks as ↑↓; the block takes the mouse, so tmux does not
copy the word under a double click.

Started by hand, outside the workspace, it floats and docks itself: `f` opens
a floating pane in the middle, which its borders resize, and docks back into a
split beside the agent:

```sh
tmux split-window -h -l 46 "$PLUGIN/blocks/agents --cwd $PWD --pane $TMUX_PANE"
```

## Which work

It shows the work you pinned with `w` (kept in `@agents-map-work` on the
agent's pane), else the one the agent is busy with, else the one the branch
names, else the one whose plans changed last. A folder of `.agents` is a work
when it has a `plan.md` or stage folders `NN-*`; skills, prompts and logs are
passed over. It reads the format of the skills (`**Статус:**`,
`**Зависит:**`, `**Слой N:**`) and the plans written before it.

The work the agent is busy with is handed over as `work`, the folder of the
work in `.agents` whose file the agent last read or changed, and again only
when it changes:

```sh
tmux-workspace set --main "$AGENT_PANE" --set work=/path/repo/.agents/initializers
```

The Claude Code mod does it after `Read`, `Edit`, `Write`, `MultiEdit` and
`NotebookEdit`. An adapter for another agent can do the same.

## What it runs

- **git, read-only:** `rev-parse`, `symbolic-ref` and `cat-file` in the
  repository, to name the branch and tell which commits a plan names exist.
- **tmux:** `show-options` and `set-option` for the pinned work and `work`,
  `display-popup` for `e`; for `f`, `tmux-workspace toggle-float` in a
  workspace, or `display-message`, `split-window` or `new-pane` and
  `kill-pane` of its own pane when started by hand.
- **The viewer:** Typora or `$AGENTS_MAP_VIEWER` for `enter` and `s`.
- **The Claude Code mod:** `tmux-workspace plugin add <its folder>` when a
  session starts and `tmux-workspace set … work=…` after the tools above, only
  when a workspace is bound on that tmux server (`@ws-cli`).
- **Network:** none.

## Develop

```
npm test                  # the block: unit tests and a real tmux on its own socket
claude plugin test .      # the mod
```
