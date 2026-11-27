// What the popup and the mini-map share: running git and tmux, drawing a
// styled line as ANSI, and the mtime signature that says the repo changed.

import { execFile, execFileSync } from 'node:child_process'
import { statSync } from 'node:fs'

import type { Snapshot } from '../hooks/graph'
import { signaturePaths } from '../hooks/load'
import type { Run } from '../hooks/load'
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
    out += `\x1b[${codes.join(';')}m${s.t}`
  }
  return `${out}\x1b[0m`
}

export function signatureOf(s: Snapshot): string {
  return signaturePaths(s)
    .map(p => {
      try {
        return String(statSync(p).mtimeMs)
      } catch {
        return '-'
      }
    })
    .join('|')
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
export function openPopup(pane: string, cwd: string, select?: string): void {
  const client = tmux([
    'list-clients',
    '-F',
    '#{client_name}',
    '-t',
    tmux(['display-message', '-p', '-t', pane, '#{session_id}']) ?? '',
  ])?.split('\n')[0]
  if (client === undefined || client === '') return
  const args = ['--cwd', cwd, '--pane', pane, ...(select === undefined ? [] : ['--select', select])]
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
