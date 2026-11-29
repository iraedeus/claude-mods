// What the popup and the mini-map share: running git and tmux, drawing a
// styled line as ANSI, looking at the files for the repo's mtime signature,
// and running a reload one at a time.

import { execFile, execFileSync } from 'node:child_process'
import { readdir, readFile, stat } from 'node:fs/promises'

import type { ReadText, Run, StatFs } from '../hooks/load'
import type { Line } from '../hooks/view'

export function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`)
  return i < 0 ? undefined : process.argv[i + 1]
}

export const run: Run = (args, dir) =>
  new Promise(resolve => {
    execFile('git', args, { cwd: dir, maxBuffer: 64 * 1024 * 1024 }, (err, stdout, stderr) => {
      const code = err === null ? 0 : typeof err.code === 'number' ? err.code : 1
      resolve({ exitCode: code, stdout: String(stdout), stderr: String(stderr) })
    })
  })

export const readText: ReadText = path => readFile(path, 'utf8').catch(() => null)

/** Runs a tmux command; its trimmed output, or null when it failed. */
export function tmux(args: string[]): string | null {
  try {
    return execFileSync('tmux', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}

// Terminal colours (30–37, 90–97): the terminal's own theme paints them,
// as it paints everything else in it. A 256-colour code would be fixed.
const COLORS: Record<string, string> = {
  suggestion: '34',
  success: '32',
  warning: '33',
  merged: '35',
  ide: '36',
  claude: '91',
  planMode: '94',
  autoAccept: '95',
  error: '31',
  inactive: '90',
}

export function sgr(line: Line): string {
  let out = ''
  for (const s of line) {
    const codes = ['0']
    if (s.c !== undefined) codes.push(COLORS[s.c] ?? '39')
    if (s.b === 1) codes.push('1')
    if (s.d === 1) codes.push('2')
    if (s.i === 1) codes.push('7')
    if (s.u === 1) codes.push('4')
    out += `\x1b[${codes.join(';')}m${s.t}`
  }
  return `${out}\x1b[0m`
}

/** The tmux pane option where the mod keeps when Claude Code's session started. */
export const SINCE_OPTION = '@gitmap-since'

/**
 * When the session started, in seconds: `--since`, else what the mod left on
 * Claude Code's pane; null when neither says (no session's commits are marked).
 */
export function sessionSince(pane: string | undefined): number | null {
  const given = arg('since') ?? (pane === undefined || pane === '' ? null : tmux(['show-options', '-pqv', '-t', pane, SINCE_OPTION]))
  const n = Number(given)
  return given !== null && given !== '' && Number.isFinite(n) ? n : null
}

/** `signatureOf`'s look at the files, through node. */
export const nodeFs: StatFs = {
  mtime: path => stat(path).then(
    st => st.mtimeMs,
    () => null,
  ),
  entries: async dir => {
    const list = await readdir(dir, { withFileTypes: true }).catch(() => [])
    return Promise.all(
      list.map(async e => ({
        name: e.name,
        isDir: e.isDirectory(),
        mtimeMs: e.isDirectory() ? 0 : ((await stat(`${dir}/${e.name}`).catch(() => null))?.mtimeMs ?? 0),
      })),
    )
  },
}

/**
 * `job`, one run at a time: a call while it runs makes one more run after it,
 * so the last call always sees what was there when it was made.
 */
export function serial(job: () => Promise<void>): () => Promise<void> {
  let running: Promise<void> | null = null
  let isPending = false
  return async () => {
    if (running !== null) {
      isPending = true
      return running
    }
    running = (async () => {
      try {
        do {
          isPending = false
          await job().catch(() => undefined)
        } while (isPending)
      } finally {
        running = null
      }
    })()
    return running
  }
}

/** Shell-quotes one word for tmux, which runs a pane's command through sh. */
export function shellQuote(s: string): string {
  return `'${s.replaceAll("'", `'\\''`)}'`
}

/** The node command that runs one of the TUI scripts beside this file. */
export function nodeCommand(script: string, args: string[]): string {
  const dir = new URL('.', import.meta.url).pathname
  return [
    process.execPath,
    '--experimental-strip-types',
    '--no-warnings',
    '--import',
    `${dir}loader.mjs`,
    `${dir}${script}`,
    ...args,
  ]
    .map(shellQuote)
    .join(' ')
}

/** Opens the big window in a tmux popup over `pane`, optionally at a commit. */
export function openPopup(pane: string, cwd: string, select?: string, since?: number | null): void {
  const client = tmux([
    'list-clients',
    '-F',
    '#{client_name}',
    '-t',
    tmux(['display-message', '-p', '-t', pane, '#{session_id}']) ?? '',
  ])?.split('\n')[0]
  if (client === undefined || client === '') return
  const args = [
    '--cwd',
    cwd,
    '--pane',
    pane,
    ...(select === undefined ? [] : ['--select', select]),
    ...(since === undefined || since === null ? [] : ['--since', String(since)]),
  ]
  // display-popup waits for the popup to close: start it in the background.
  execFile('tmux', [
    'display-popup',
    '-E',
    '-c',
    client,
    '-t',
    pane,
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
    nodeCommand('gitmap.ts', args),
  ])
}
