// The agents block: every agent on the tmux server, how it stands and since
// when; ↑↓ pick, enter goes to it (its session, window and pane) and closes
// the list, n asks for a branch and starts the picked agent in a worktree of
// it (tmux-workspace spawn), q or Esc closes it.
//
//   list.ts            the list, in its pane (a modal block)
//   list.ts --jump %N  go to pane %N, from the client of this pane

import { execFileSync } from 'node:child_process'
import { basename } from 'node:path'

import { MARK, shortName, waited } from './badge.ts'
import { agentsNow, tmux } from './server.ts'
import type { Agent } from './state.ts'

const WORD = { here: 'тут', working: 'работает', waiting: 'ждёт вас' } as const
const COLOUR = { here: '0', working: '34', waiting: '33' } as const

/** The branch of a folder's repository, or ''. */
function branchOf(cwd: string): string {
  try {
    return execFileSync('git', ['-C', cwd, 'symbolic-ref', '--short', '-q', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

/** Goes to `pane`: the client this list is on switches to its session, window and pane. */
export function jump(pane: string): void {
  tmux(['switch-client', '-t', pane])
  tmux(['select-window', '-t', pane])
  tmux(['select-pane', '-t', pane])
}

const jumpTo = process.argv.indexOf('--jump')
if (jumpTo >= 0) {
  jump(process.argv[jumpTo + 1] ?? '')
  process.exit(0)
}

let agents: Agent[] = []
let at = 0
/** The branch being typed after n, while it is. */
let asking: string | undefined
/** What went wrong last, said under the list. */
let said = ''
const branches = new Map<string, string>()

function load(): void {
  agents = agentsNow()
  // The one that waits longest first, then the working, then the rest.
  const rank = { waiting: 0, working: 1, here: 2 }
  agents.sort((a, b) => rank[a.state] - rank[b.state] || a.since - b.since)
  for (const a of agents) if (!branches.has(a.cwd)) branches.set(a.cwd, branchOf(a.cwd))
  at = Math.min(at, Math.max(0, agents.length - 1))
}

function draw(): void {
  const columns = process.stdout.columns ?? 60
  const now = Date.now()
  const lines =
    agents.length === 0
      ? [' \x1b[2mНет агентов на этом сервере.\x1b[0m']
      : agents.map((a, i) => {
          const where = `${basename(a.cwd)}${branches.get(a.cwd) ? ` (${branches.get(a.cwd)})` : ''}`
          const since = a.state === 'here' ? '' : waited(a.since, now)
          const text = ` \x1b[${COLOUR[a.state]}m${MARK[a.state]}\x1b[0m ${shortName(a.agent).padEnd(7)} ${where.padEnd(28).slice(0, 28)} ${WORD[a.state].padEnd(9)} ${since}`
          return i === at ? `\x1b[1;4m${text.slice(0, columns)}\x1b[0m` : text.slice(0, columns)
        })
  lines.push('')
  if (said !== '') lines.push(` \x1b[33m${said.slice(0, columns - 2)}\x1b[0m`)
  lines.push(asking === undefined ? ' \x1b[2m⏎ перейти  ↑↓ выбор  n новый агент в worktree  q закрыть\x1b[0m' : ` ветка: ${asking}▏  \x1b[2m⏎ запустить  esc отмена\x1b[0m`)
  process.stdout.write(`\x1b[H${lines.map(l => `${l}\x1b[K`).join('\r\n')}\x1b[J`)
}

process.stdout.write('\x1b[?1049h\x1b[?25l')
process.on('exit', () => process.stdout.write('\x1b[?25h\x1b[?1049l'))
process.stdin.setRawMode?.(true)
process.stdin.setEncoding('utf8')
/** Starts the picked agent on `branch` in a worktree of its own, through the workspace's command. */
function spawnOn(branch: string): boolean {
  const target = agents[at]
  const cli = tmux(['show-options', '-g', '-v', '-q', '@ws-cli']).trim()
  if (target === undefined || cli === '') {
    said = cli === '' ? 'нет workspace на этом сервере' : 'нет агента'
    return false
  }
  try {
    execFileSync(cli, ['spawn', branch, '--pane', target.pane], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
    return true
  } catch (err) {
    said = String((err as { stderr?: unknown }).stderr ?? err).trim().replace(/^tmux-workspace: /, '')
    return false
  }
}

function onAsking(key: string): void {
  if (key === '\x1b' || key === '\x03') asking = undefined
  else if (key === '\r') {
    const branch = (asking ?? '').trim()
    asking = undefined
    if (branch !== '' && spawnOn(branch)) process.exit(0)
  } else if (key === '\x7f' || key === '\b') asking = (asking ?? '').slice(0, -1)
  else if (!key.startsWith('\x1b')) asking = `${asking ?? ''}${key.replace(/[\x00-\x1f]/g, '')}`
  draw()
}

process.stdin.on('data', (key: string) => {
  if (asking !== undefined) return onAsking(key)
  if (key === 'q' || key === '\x1b' || key === '\x03') process.exit(0)
  said = ''
  if (key === 'n' && agents.length > 0) asking = ''
  else if (key === '\x1b[A' || key === 'k') at = Math.max(0, at - 1)
  else if (key === '\x1b[B' || key === 'j') at = Math.min(agents.length - 1, at + 1)
  else if (key === '\r') {
    const target = agents[at]
    if (target !== undefined) {
      jump(target.pane)
      process.exit(0)
    }
  }
  draw()
})
process.stdout.on('resize', draw)
setInterval(() => {
  load()
  draw()
}, 1000)
load()
draw()
