<img src=".claude-plugin/icon.png" width="96" align="right" alt="">

# git-map

A local git graph for [Claude Code](https://code.claude.com): your branches, `origin`, `HEAD` and uncommitted changes, kept up to date as Claude runs git.

- **`/gitmap`** opens a big floating window centred over the session: the commit list with the graph, short hashes, subjects and branch badges. Arrows move, Enter shows a commit's details with its diff stats, `i` / `b` type the hash or branch name into Claude's prompt.
- **The mini-map** sits in the bottom-right corner above the prompt (44×9): the commits around `HEAD` with hashes and branches. It never takes the keyboard; a click opens the big window at that commit.

![The big window over Claude Code: the commit graph with branch badges and the selected commit's details](docs/window.png)

![The mini-map in the bottom-right corner, above Claude Code's prompt](docs/minimap.png)

The floating window and the mini-map are drawn by tmux over Claude Code, so Claude Code has to run inside tmux (see below). Without tmux, `/gitmap` opens the same graph in a Claude Code pane instead.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin marketplace add iraedeus/claude-mods
/plugin install git-map@claude-mods
```

Pick a scope (user scope makes it available in every project). From a shell:

```
claude plugin marketplace add iraedeus/claude-mods
claude plugin install git-map@claude-mods
```

In the desktop app, where `/plugin` does not run: click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `iraedeus/claude-mods`, then **Add plugin**.

### Requirements

- Claude Code with mods (function hooks); the mod API is early access and may change between releases.
- `git` and Node.js 22.6 or newer on `PATH` (the floating window and the mini-map are small Node programs).
- tmux 3.3 or newer for the floating window, tmux 3.7 or newer for the mini-map (floating panes).

## Run Claude Code inside tmux

Save this tmux configuration, which hides tmux (no status bar) and passes mouse, keys and colors through:

```sh
mkdir -p ~/.config/claude-git-map
curl -fsSL https://raw.githubusercontent.com/iraedeus/claude-mods/main/git-map/tui/tmux.conf \
  -o ~/.config/claude-git-map/tmux.conf
```

Then wrap `claude` in your shell so each session starts in its own tmux session on a separate socket (your own tmux is left alone). `CLAUDE_CODE_TMUX_TRUECOLOR=1` keeps Claude Code's full colors, which it otherwise limits to 256 inside tmux.

zsh (`~/.zshrc`):

```zsh
claude() {
  if [[ -n $TMUX || ! -t 1 || " $* " == *" -p "* || " $* " == *" --print "* ]]; then
    command claude "$@"
    return
  fi
  tmux -L claude -f ~/.config/claude-git-map/tmux.conf \
    new-session -s "claude-$$" -c "$PWD" -e CLAUDE_CODE_TMUX_TRUECOLOR=1 \
    -- "$(whence -p claude)" "$@"
}
```

bash (`~/.bashrc`):

```bash
claude() {
  if [[ -n $TMUX || ! -t 1 || " $* " == *" -p "* || " $* " == *" --print "* ]]; then
    command claude "$@"
    return
  fi
  tmux -L claude -f ~/.config/claude-git-map/tmux.conf \
    new-session -s "claude-$$" -c "$PWD" -e CLAUDE_CODE_TMUX_TRUECOLOR=1 \
    -- "$(type -P claude)" "$@"
}
```

To run Claude Code without tmux once (for example for `/terminal-setup`, which Claude Code asks to run outside tmux): `TMUX=1 claude`.

## Use

| Command | What it does |
| --- | --- |
| `/gitmap` | Open the big window (a pane outside tmux; run it again to close the pane) |
| `/gitmap mini` | Turn the mini-map off or on; remembered across sessions (on by default) |

Keys in the big window:

![Zoomed out with z: branches and forks only, straight runs folded into (+N)](docs/zoom.png)

| Keys | Action |
| --- | --- |
| `↑` `↓`, `j` `k` | move |
| `PgUp` `PgDn`, `u` `d` | half a page |
| `g`, `Home` | back to `HEAD` |
| `p` | first parent |
| `t`, `Tab` | next branch |
| `Enter`, `o` | commit details: author, date, message, files and `+added −removed` |
| `z` | all commits ⇄ branches only (straight runs folded into `(+N)`) |
| `i` / `b` | type the hash / branch name into Claude's prompt and close |
| `r` | refresh |
| `q`, `Esc` | close |
| mouse | click selects, click again for details, wheel scrolls |

The graph shows local branches and `origin/*`. A badge's `↑2↓1` is how far the branch is ahead of / behind its upstream, and `*` after `HEAD`'s branch means uncommitted changes (counted as `+staged ~modified ?untracked` in the header). A command stopped half-way shows next to the branch, with the unmerged paths: `REBASE 2/3 ✗1 conflict` (also `MERGE`, `CHERRY-PICK`, `REVERT`, `AM`, `BISECT`); in the mini-map it takes the counts' place until it ends. Both views reload right after git commands Claude runs and notice your own commits within a couple of seconds.

## With tmux-workspace

git-map is also a [tmux-workspace](https://github.com/iraedeus/tmux-workspace/blob/main/tmux-workspace/README.md) plugin: `workspace.toml` brings the `git-map` block (the window in a strip, the mini-map while it floats, key `g`). When a workspace is bound on Claude Code's tmux server, the mod adds the plugin to it at the start of each session (`tmux-workspace plugin add`, from the folder Claude Code keeps it in) and opens no mini-map of its own. Without Claude Code: `tmux-workspace plugin add <this folder>`.

## What it runs

A mod runs inside Claude Code with your permissions and is not sandboxed, so here is everything this one does. The source is plain, readable TypeScript in `hooks/` and `tui/`.

- **git, read-only, in the session's folder:** `rev-parse`, `symbolic-ref`, `for-each-ref`, `log`, `show`, and `status` with `--no-optional-locks` so it never rewrites the index. It reads the files git keeps under `.git` for a rebase, merge, cherry-pick, revert, `am` or bisect in progress (`rebase-merge/`, `rebase-apply/`, `MERGE_HEAD` and the like) to show which one stopped. While a view is open it also checks the modification times of a few files under `.git` every 1.5 seconds to notice your own commits.
- **tmux, only when Claude Code runs inside tmux:** `display-popup` opens the big window; `new-pane` places the mini-map as a floating pane when a session starts (unless turned off with `/gitmap mini`), `set-option -p` tags it and `kill-pane` removes it when the session ends or the window is resized; `list-clients`, `list-panes`, `display-message` and `select-pane` find panes and hand the keyboard back to Claude Code. `send-keys` types `r` into the mini-map's own pane right after Claude runs a git command (so it reloads), and types the hash or branch name you picked with `i` / `b` into Claude Code's prompt.
- **tmux-workspace, only when a workspace is bound on that tmux server** (it sets `@ws-cli`): `tmux-workspace plugin add <git-map's folder>` when a session starts, which records the folder in tmux-workspace's registry (`~/.local/state/tmux-workspace/plugins.json`), and `tmux-workspace event git.change` after Claude runs git.
- **node:** runs the two TUI programs, `tui/gitmap.ts` (the big window) and `tui/minimap.ts` (the mini-map).
- **Inside Claude Code:** registers the `/gitmap` command, opens a pane outside tmux, puts the picked hash or branch into the prompt box there, and keeps whether the mini-map is on in the mod's own storage.
- **Network:** none. The mod sends nothing anywhere and reads no credentials.

The setup steps above are manual and optional: downloading `tui/tmux.conf` from this repository with `curl`, and adding the `claude` shell function to your shell's startup file. The mod itself never edits your files.

## Develop

```sh
claude plugin validate .
claude plugin test .
```

`hooks/` holds the mod (`register.tsx`) and the graph logic shared with the TUI programs in `tui/` (`gitmap.ts` is the big window, `minimap.ts` the mini-map).

The screenshots come from a real Claude Code session on a demo repository, captured from tmux; the session's folder path is shortened in them.

## License

MIT
