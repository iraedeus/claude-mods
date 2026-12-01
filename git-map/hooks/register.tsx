import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { GitMapMode, GitMapView } from '../types'
import { nearestVisible } from './graph'
import type { Snapshot, Zoom } from './graph'
import {
  buildModel,
  loadDetails,
  loadSnapshot,
  loadStatus,
  LOG_LIMIT,
  sameStatus,
  selectedIndex,
  signatureOf,
} from './load'
import type { ReadText, Run, StatFs } from './load'
import { buildFrame, filesText, findMatch, labelFor, rangeText, terminalColor } from './view'
import type { Details, Frame, Model } from './view'

const PANE = 'git-map'
const COMMAND = 'gitmap'
const POLL_MS = 1500
const STATUS_EVERY = 2 // polls between `git status` runs
const PANE_COLUMNS = 120
const PANE_ROWS = 40

const rev = atom({ plugin: 'git-map', key: 'rev' } as const, 0)
const EMPTY_VIEW: GitMapView = {
  selected: null,
  zoom: 'all',
  isDetailsOpen: false,
  isHelpOpen: false,
  search: null,
  mark: null,
}
const view = atom({ plugin: 'git-map', key: 'view' } as const, EMPTY_VIEW, { shape: 'view-3' })
/** The tmux pane option the TUIs read the session's start from. */
const SINCE_OPTION = '@gitmap-since'
const mode = atom({ plugin: 'git-map', key: 'mode' } as const, 'closed' as GitMapMode, {
  shape: 'mode-2',
})

// Module variables start over on a hot reload: session.start reloads them.
let snap: Snapshot | null = null
let loadError: string | null = null
let isLoading = false
let isPending = false
let poller: { cancel: () => void } | null = null
let pollCount = 0
let isPolling = false
let lastSignature = ''
let modelCache: { snap: Snapshot; zoom: Zoom; model: Model } | null = null
let lastFrame: Frame | null = null
/** When this Claude Code started, in seconds: its commits are drawn `●`. */
let since: number | null = null
/** The node a search started from: typing selects the first match from there. */
let searchFrom = 0
const details = new Map<string, Details | 'loading' | 'error'>()

type $T = EngineInterface

function runner($: $T): Run {
  return async (args, cwd) => {
    const res = await $.process.run(['git', ...args], { cwd, timeoutMs: 15000 })
    return { exitCode: res.exitCode, stdout: res.stdout, stderr: res.stderr }
  }
}

function reader($: $T): ReadText {
  return path => $.fs.read(path).then(
    text => text,
    () => null,
  )
}

async function bump($: $T) {
  await update($, rev, n => (n ?? 0) + 1)
}

function modelOf(s: Snapshot, zoom: Zoom): Model {
  if (modelCache === null || modelCache.snap !== s || modelCache.zoom !== zoom) {
    modelCache = { snap: s, zoom, model: buildModel(s, zoom, true) }
  }
  return modelCache.model
}

/** Reloads the graph; concurrent calls fold into one more run. */
async function load($: $T): Promise<void> {
  if (isLoading) {
    isPending = true
    return
  }
  isLoading = true
  try {
    do {
      isPending = false
      try {
        // Read before the load: a commit that lands while git runs is then
        // seen by the next poll, not taken for what this load saw.
        const stamp = await signature($)
        const res = await loadSnapshot(runner($), reader($), await $.session.cwd())
        if ('error' in res) {
          snap = null
          loadError = res.error
        } else {
          snap = res.snap
          loadError = null
          lastSignature = stamp
        }
      } catch (err) {
        loadError = err instanceof Error ? err.message : String(err)
      }
    } while (isPending)
  } finally {
    isLoading = false
  }
  await bump($)
}

async function refreshStatus($: $T): Promise<void> {
  const s = snap
  if (s === null) return
  const status = await loadStatus(runner($), s.root)
  if (status === null || snap !== s || sameStatus(status, s.status)) return
  snap = { ...s, status }
  await bump($)
}

function statFs($: $T): StatFs {
  return {
    mtime: path => $.fs.stat(path).then(
      st => st.mtimeMs,
      () => null,
    ),
    entries: dir => $.fs.list(dir).then(
      list => list.map(e => ({ name: e.name, isDir: e.kind === 'dir', mtimeMs: e.mtimeMs })),
      () => [],
    ),
  }
}

async function signature($: $T): Promise<string> {
  const s = snap
  return s === null ? '' : signatureOf(s, statFs($))
}

async function poll($: $T): Promise<void> {
  if (isPolling) return
  isPolling = true
  try {
    pollCount++
    if (snap === null) {
      if (pollCount % STATUS_EVERY === 0) await load($)
      return
    }
    if ((await signature($)) !== lastSignature) await load($)
    else if (pollCount % STATUS_EVERY === 0) await refreshStatus($)
  } catch {
    // A failed poll waits for the next one.
  } finally {
    isPolling = false
  }
}

function startPolling($: $T) {
  if (poller !== null) return
  poller = $.clock.every(POLL_MS, () => {
    void poll($)
  })
}

function stopPolling() {
  poller?.cancel()
  poller = null
}

async function ensureDetails($: $T, hash: string): Promise<Details | null> {
  const s = snap
  const known = details.get(hash)
  if (s === null || known === 'loading' || known === 'error') return null
  if (known !== undefined) return known
  details.set(hash, 'loading')
  await bump($)
  let got: Details | null = null
  try {
    got = await loadDetails(runner($), s.root, hash)
    details.set(hash, got)
  } catch {
    details.set(hash, 'error')
  }
  await bump($)
  return got
}

async function frameFor($: $T, columns: number, rows: number): Promise<Frame> {
  await read($, rev)
  const v = await read($, view)
  const s = snap
  if (s === null) {
    const lines = [[{ t: loadError ?? 'Loading…', d: 1 as const }]]
    return { lines, hashes: [null], graphRows: 1 }
  }
  const model = modelOf(s, v.zoom)
  const selected = selectedIndex(model, s, v.selected)
  const selHash = model.nodes[selected]?.hash
  const frame = buildFrame({
    snap: s,
    model,
    selected,
    zoom: v.zoom,
    isDetailsOpen: v.isDetailsOpen,
    isHelpOpen: v.isHelpOpen,
    details: selHash === undefined ? undefined : details.get(selHash),
    columns,
    rows,
    logLimit: LOG_LIMIT,
    footer: 'none',
    since,
    search: v.search ?? null,
    mark: v.mark ?? null,
  })
  lastFrame = frame
  return frame
}

async function isPaneUp($: $T): Promise<boolean> {
  return (await $.ui.panes()).some(p => p.id === PANE)
}

async function close($: $T): Promise<void> {
  await update($, mode, () => 'closed' as GitMapMode)
  stopPolling()
  if (await isPaneUp($)) await $.ui.close({ id: PANE })
}

/** Types into the prompt and says whether it could. */
async function fill($: $T, text: string): Promise<void> {
  const filled = await $.prompt.fill({ text: `${text} `, mode: 'insert' })
  $.ui.toast(filled.isFilled ? `Inserted "${text}" into the prompt` : 'Could not insert into the prompt')
}

/** The search's query as typed so far: the first match from where it started is selected. */
async function typeSearch($: $T, query: string, isDone: boolean): Promise<void> {
  const v = await read($, view)
  const s = snap
  let selected = v.selected
  if (s !== null) {
    const m = modelOf(s, v.zoom)
    const hit = findMatch(m.nodes, query, searchFrom, 1, true)
    if (hit !== null) selected = m.nodes[hit]?.hash ?? selected
  }
  const search = isDone && query.trim() === '' ? null : { query, isTyping: !isDone }
  await update($, view, cur => ({ ...(cur ?? v), search, selected }))
}

async function act($: $T, action: string): Promise<void> {
  if (action === 'close') return close($)
  if (action === 'clear') {
    await update($, view, cur => ({ ...(cur ?? EMPTY_VIEW), search: null, mark: null }))
    return
  }
  if (action === 'refresh') {
    details.clear()
    return load($)
  }
  const v = await read($, view)
  if (action === 'help') {
    await update($, view, cur => ({ ...(cur ?? v), isHelpOpen: !(cur ?? v).isHelpOpen }))
    return
  }
  const s = snap
  if (s === null) return
  const m = modelOf(s, v.zoom)
  if (m.nodes.length === 0) return
  const sel = selectedIndex(m, s, v.selected)
  const selHash = m.nodes[sel]?.hash ?? null
  const half = Math.max(1, Math.floor((lastFrame?.graphRows ?? 20) / 2))

  const select = async (index: number) => {
    const clamped = Math.max(0, Math.min(m.nodes.length - 1, index))
    const hash = m.nodes[clamped]?.hash ?? null
    await update($, view, cur => ({ ...(cur ?? v), selected: hash, isHelpOpen: false }))
    if (v.isDetailsOpen && hash !== null) await ensureDetails($, hash)
  }

  switch (action) {
    case 'down':
      return select(sel + 1)
    case 'up':
      return select(sel - 1)
    case 'pgdn':
      return select(sel + half)
    case 'pgup':
      return select(sel - half)
    case 'head': {
      const head = s.head.hash
      const near = head === null ? null : nearestVisible(head, s.commits, m.nodes)
      return select(near === null ? 0 : (m.index.get(near) ?? 0))
    }
    case 'parent': {
      const parent = m.nodes[sel]?.parents[0]
      if (parent === undefined) return
      return select(m.index.get(parent) ?? sel)
    }
    case 'branch': {
      for (let step = 1; step <= m.nodes.length; step++) {
        const i = (sel + step) % m.nodes.length
        const hash = m.nodes[i]?.hash
        if (hash !== undefined && s.refs.some(r => r.hash === hash)) return select(i)
      }
      return
    }
    case 'zoom': {
      const zoom: Zoom = v.zoom === 'all' ? 'compact' : 'all'
      const next = modelOf(s, zoom)
      const keep = selHash === null ? null : nearestVisible(selHash, s.commits, next.nodes)
      await update($, view, cur => ({ ...(cur ?? v), zoom, selected: keep ?? selHash }))
      return
    }
    case 'details': {
      const isOpen = !v.isDetailsOpen
      await update($, view, cur => ({ ...(cur ?? v), isDetailsOpen: isOpen, isHelpOpen: false }))
      if (isOpen && selHash !== null) await ensureDetails($, selHash)
      return
    }
    case 'search':
      searchFrom = sel
      await update($, view, cur => ({ ...(cur ?? v), search: { query: '', isTyping: true }, isHelpOpen: false }))
      return
    case 'next':
    case 'prev': {
      if (v.search === null || v.search === undefined) return
      const hit = findMatch(m.nodes, v.search.query, sel, action === 'next' ? 1 : -1)
      return hit === null ? undefined : select(hit)
    }
    case 'mark': {
      const mark = v.mark === selHash ? null : selHash
      await update($, view, cur => ({ ...(cur ?? v), mark }))
      return
    }
    case 'files': {
      if (selHash === null) return
      const d = await ensureDetails($, selHash)
      if (d !== null && d.files.length > 0) await fill($, filesText(d))
      return
    }
    case 'hash': {
      if (selHash === null) return
      const mark = v.mark ?? null
      await fill($, mark !== null && mark !== selHash ? rangeText(s, mark, selHash) : selHash.slice(0, 7))
      return
    }
    case 'name':
      if (selHash === null) return
      await fill($, labelFor(s, selHash) ?? selHash.slice(0, 7))
      return
  }
}

function shellQuote(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`
}

/** The tmux pane and client Claude Code runs in, and node for the TUI, if all exist. */
async function popupHost(
  $: $T,
): Promise<{ pane: string; client: string; node: string } | null> {
  const script = [
    'printf "%s\\n%s\\n" "$TMUX" "$TMUX_PANE"',
    'command -v node || echo',
    '[ -n "$TMUX_PANE" ] && tmux list-clients -F "#{client_name}" ' +
      '-t "$(tmux display-message -p -t "$TMUX_PANE" "#{session_id}")" | head -n 1',
  ].join('; ')
  const env = await $.process.run(['sh', '-c', script])
  const [socket = '', pane = '', node = '', client = ''] = env.stdout
    .split('\n')
    .map(l => l.trim())
  if (socket === '' || pane === '' || node === '') return null
  // No attached client (a detached session): the mini-map still works, the popup does not.
  return { pane, client, node }
}

/** Opens the TUI in a tmux popup centred over Claude Code; returns at once. */
async function openPopup(
  $: $T,
  host: { pane: string; client: string; node: string },
): Promise<void> {
  const cwd = await $.session.cwd()
  const root = $.plugin.root
  const command = [
    host.node,
    '--experimental-strip-types',
    '--no-warnings',
    '--import',
    `${root}/tui/loader.mjs`,
    `${root}/tui/gitmap.ts`,
    '--cwd',
    cwd,
    '--pane',
    host.pane,
    ...(since === null ? [] : ['--since', String(since)]),
  ]
    .map(shellQuote)
    .join(' ')
  const argv = [
    'tmux',
    'display-popup',
    '-E',
    '-c',
    host.client,
    '-t',
    host.pane,
    '-d',
    cwd,
    '-w',
    '80%',
    '-h',
    '80%',
    '-b',
    'rounded',
    '-S',
    'fg=blue',
    '-T',
    ' git-map ',
    command,
  ]
  // display-popup waits for the popup to close; let it run on its own.
  void (async () => {
    try {
      for await (const chunk of $.process.spawn({ argv })) void chunk
    } catch {
      // tmux refused: nothing was drawn.
    }
  })()
}

/** Runs one of the TUI scripts with node and waits for it (the mini-map's --spawn/--kill). */
async function runTui($: $T, host: { node: string }, script: string, args: string[]) {
  await $.process.run(
    [
      host.node,
      '--experimental-strip-types',
      '--no-warnings',
      '--import',
      `${$.plugin.root}/tui/loader.mjs`,
      `${$.plugin.root}/tui/${script}`,
      ...args,
    ],
    { timeoutMs: 15000 },
  )
}

/**
 * When this Claude Code started: what its tmux pane keeps from before (a hot
 * reload starts the module over), else now, left on the pane for the TUIs.
 */
async function startSession($: $T): Promise<void> {
  const res = await $.process.run([
    'sh',
    '-c',
    `[ -n "$TMUX_PANE" ] && tmux show-options -pqv -t "$TMUX_PANE" ${SINCE_OPTION} || true`,
  ])
  const kept = Number(res.stdout.trim())
  if (res.stdout.trim() !== '' && Number.isFinite(kept)) {
    since = kept
    return
  }
  since ??= Math.floor((await $.clock.now()) / 1000)
  await $.process.run([
    'sh',
    '-c',
    `[ -n "$TMUX_PANE" ] && tmux set-option -p -t "$TMUX_PANE" ${SINCE_OPTION} ${since} || true`,
  ])
}

async function isMiniOn($: $T): Promise<boolean> {
  return (await $.store.get('mini')) !== false
}

async function showMini($: $T, host: { pane: string; node: string }): Promise<void> {
  await runTui($, host, 'minimap.ts', ['--spawn', '--pane', host.pane, '--cwd', await $.session.cwd()])
}

async function hideMini($: $T, host: { pane: string; node: string }): Promise<void> {
  await runTui($, host, 'minimap.ts', ['--kill', '--pane', host.pane])
}

/**
 * The tmux-workspace command when a workspace is bound on Claude Code's tmux
 * server (its `bind` sets @ws-cli), else null: then git-map is one of its
 * blocks and opens no mini-map of its own.
 */
async function workspaceCli($: $T): Promise<string | null> {
  const res = await $.process.run(['sh', '-c', '[ -n "$TMUX" ] && tmux show-options -gqv @ws-cli || true'])
  const cli = res.stdout.trim()
  return cli === '' ? null : cli
}

/**
 * Whether git-map is the workspace's block here: a workspace is bound on
 * Claude Code's tmux server, or tmux-workspace started this session
 * (`TMUX_WORKSPACE`) and binds it a moment after. Either way, no mini-map.
 */
async function isInWorkspace($: $T): Promise<boolean> {
  const res = await $.process.run(['sh', '-c', '[ -n "$TMUX_WORKSPACE" ] && echo 1 || true'])
  return res.stdout.trim() !== '' || (await workspaceCli($)) !== null
}

/** How long a session that starts waits for the workspace to bind, in 0.5 s steps. */
const JOIN_TRIES = 20

/**
 * Adds this plugin to the tmux workspace's registry (`plugin add`), so the
 * workspace has its block: from the folder Claude Code keeps the plugin in
 * now, a new one after each update. The workspace may bind a moment after
 * this session starts, so this waits for it a while; outside tmux, or with no
 * workspace, it does nothing. Adding the same folder again changes nothing.
 */
async function joinWorkspace($: $T): Promise<void> {
  if ((await popupHost($)) === null) return
  for (let i = 0; i < JOIN_TRIES; i++) {
    const cli = await workspaceCli($)
    if (cli !== null) {
      await $.process.run(['sh', cli, 'plugin', 'add', $.plugin.root], { timeoutMs: 15000 })
      return
    }
    await $.clock.sleep(500)
  }
}

/** Tells the mini-map to reload now (it also polls on its own). */
async function pokeMini($: $T): Promise<void> {
  await $.process.run([
    'sh',
    '-c',
    '[ -n "$TMUX_PANE" ] && tmux list-panes -t "$TMUX_PANE" -F "#{pane_id} #{@gitmap-mini}" | ' +
      'while read -r id owner; do [ "$owner" = "$TMUX_PANE" ] && tmux send-keys -t "$id" r; done; true',
  ])
}

/** The fallback outside tmux: a pane (docked in fullscreen, inline otherwise). */
async function openPane($: $T): Promise<void> {
  await load($)
  await update($, view, cur => ({
    ...(cur ?? EMPTY_VIEW),
    selected: snap?.head.hash ?? null,
    isHelpOpen: false,
    search: null,
    mark: null,
  }))
  const opened = await $.ui.open({
    id: PANE,
    title: 'git-map',
    focus: true,
    closeOnEscape: true,
    rows: PANE_ROWS,
    columns: PANE_COLUMNS,
    backgroundColor: 'transparent',
  })
  if (!opened.isPlaced) return
  await update($, mode, () => 'pane' as GitMapMode)
  startPolling($)
}

const PANE_KEYS: { hotkey: string; label: string; action: string }[] = [
  { hotkey: 'j', label: '↓', action: 'down' },
  { hotkey: 'k', label: '↑', action: 'up' },
  { hotkey: 'o', label: 'details', action: 'details' },
  { hotkey: 'z', label: 'zoom', action: 'zoom' },
  { hotkey: 's', label: 'search', action: 'search' },
  { hotkey: 'n', label: 'next match', action: 'next' },
  { hotkey: 'v', label: 'mark', action: 'mark' },
  { hotkey: 'x', label: 'clear', action: 'clear' },
  { hotkey: 'i', label: 'hash→prompt', action: 'hash' },
  { hotkey: 'b', label: 'branch→prompt', action: 'name' },
  { hotkey: 'f', label: 'files→prompt', action: 'files' },
  { hotkey: 'h', label: 'keys', action: 'help' },
  { hotkey: 'q', label: 'close', action: 'close' },
  { hotkey: 'd', label: '½↓', action: 'pgdn' },
  { hotkey: 'u', label: '½↑', action: 'pgup' },
  { hotkey: 'g', label: 'HEAD', action: 'head' },
  { hotkey: 'p', label: 'parent', action: 'parent' },
  { hotkey: 't', label: 'next branch', action: 'branch' },
  { hotkey: 'r', label: 'refresh', action: 'refresh' },
]

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: COMMAND,
      description: 'Show the local git graph; `/gitmap mini` toggles the mini-map',
      argumentHint: '[mini]',
    })
    void joinWorkspace($).catch(() => undefined)
    void (async () => {
      await startSession($).catch(() => undefined)
      // With a tmux workspace git-map is its block; else the mini-map.
      const host = await popupHost($)
      if (host !== null && (await isMiniOn($)) && !(await isInWorkspace($))) await showMini($, host)
    })().catch(() => undefined)
    if ((await read($, mode)) === 'pane') {
      if (await isPaneUp($)) {
        startPolling($)
        void load($)
      } else {
        await update($, mode, () => 'closed' as GitMapMode)
      }
    }
    return next(e)
  })

  on('session.end', async ($, e, next) => {
    // /clear (/new) and /resume end the conversation, not Claude Code, and no
    // session.start follows: the mini-map and the polling stay.
    if (e.reason === 'clear' || e.reason === 'resume') return next(e)
    stopPolling()
    try {
      const host = await popupHost($)
      if (host !== null) await hideMini($, host)
    } catch {
      // tmux is gone already.
    }
    return next(e)
  })

  on('command.run', { command: COMMAND }, async ($, e) => {
    if (e.args.trim() === 'mini') {
      const host = await popupHost($)
      const isOn = !(await isMiniOn($))
      await $.store.set('mini', isOn)
      if (host === null) {
        return { text: `Mini-map ${isOn ? 'on' : 'off'}: it shows when Claude Code runs inside tmux.` }
      }
      if (isOn) await showMini($, host)
      else await hideMini($, host)
      return { text: `Mini-map ${isOn ? 'on' : 'off'}.` }
    }
    if (await isPaneUp($)) {
      await close($)
      return {}
    }
    const host = await popupHost($)
    if (host !== null && host.client !== '') {
      await openPopup($, host)
      return {}
    }
    await openPane($)
    return {}
  })

  on('ui.close', async ($, e, next) => {
    const result = await next(e)
    if (e.id === PANE && (await read($, mode)) === 'pane') {
      await update($, mode, () => 'closed' as GitMapMode)
      stopPolling()
    }
    return result
  })

  // Redraw the pane right after git commands Claude runs, and keep the dirty
  // mark honest after edits, while it is up.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    const isGit = e.tool === 'Bash' && /(^|[\s;&|(`])git(\s|$)/.test(e.command)
    try {
      if (isGit) {
        await pokeMini($)
        const cli = await workspaceCli($)
        const host = cli === null ? null : await popupHost($)
        if (cli !== null && host !== null) await $.process.run(['sh', cli, 'event', 'git.change', '--main', host.pane], { timeoutMs: 15000 })
      }
      if (poller === null) return result
      if (isGit) await load($)
      else if (['Bash', 'Edit', 'Write', 'NotebookEdit'].includes(String(e.tool))) {
        await refreshStatus($)
      }
    } catch {
      // The graph catches up at the next poll.
    }
    return result
  }).catch(($, e, next) => next(e))

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input } = $.ui.resolve(e)
    const columns = e.props.bodyColumns
    const v = await read($, view)
    const isTyping = v.search?.isTyping === true
    const keyRows = Math.ceil(
      PANE_KEYS.reduce((sum, k) => sum + k.label.length + 5, 0) / Math.max(20, columns),
    )
    const frame = await frameFor(
      $,
      columns,
      Math.max(6, e.props.scroll.bodyRows - keyRows - 1 - (isTyping ? 1 : 0)),
    )
    return (
      <Box flexDirection="column">
        {frame.lines.map(line => (
          <Text wrap="truncate-end">
            {line.length === 0
              ? ' '
              : line.map(s => (
                  <Text
                    {...(s.c === undefined ? {} : { color: terminalColor(s.c) })}
                    bold={s.b === 1}
                    dimColor={s.d === 1}
                    inverse={s.i === 1}
                    underline={s.u === 1}
                  >
                    {s.t}
                  </Text>
                ))}
          </Text>
        ))}
        {isTyping ? (
          <Input
            key="search"
            label="/"
            placeholder="subject or hash"
            value={v.search?.query ?? ''}
            submitLabel="keep"
            autoFocus
            onInput={value => void typeSearch($, value, false)}
            onSubmit={value => void typeSearch($, value, true)}
          />
        ) : null}
        <Box flexDirection="row" flexWrap="wrap" columnGap={2} marginTop={1}>
          {PANE_KEYS.map(k => (
            <Button
              key={`key-${k.hotkey}`}
              hotkey={k.hotkey}
              plain
              dimColor
              {...(k.hotkey === 'o' && !isTyping ? { autoFocus: true as const } : {})}
              onPress={() => act($, k.action)}
            >
              {k.label}
            </Button>
          ))}
        </Box>
      </Box>
    )
  })
}
