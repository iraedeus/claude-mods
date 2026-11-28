// agents-status with tmux-workspace, on a real tmux of its own: the hook puts
// the badges, the list shows the agents and goes to one.

import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
/** tmux-workspace's command: TMUX_WORKSPACE_CLI, else a copy beside this repository. */
const CLI = process.env.TMUX_WORKSPACE_CLI || join(ROOT, '..', '..', 'tmux-workspace', 'tmux-workspace', 'cli', 'tmux-workspace')
const SOCKET = `agents-status-test-${process.pid}`
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'agents-status-')))
/** A repository of its own for codex, so a worktree made from the list lands beside it, in the test's folder. */
const proj = join(dir, 'proj')
const env = { ...process.env, XDG_STATE_HOME: join(dir, 'state'), TMUX_WORKSPACE_SOCKET: SOCKET, TMUX_WORKSPACE_CONFIG: join(dir, 'none.toml') }
delete env.TMUX
delete env.TMUX_PANE
const t = (...args: string[]) => execFileSync('tmux', ['-L', SOCKET, ...args], { encoding: 'utf8', env })
const ws = (...args: string[]) => execFileSync(CLI, args, { encoding: 'utf8', env })

let a = ''
let b = ''
const badge = (pane: string) => t('show-options', '-p', '-qv', '-t', pane, '@ws-badge').trim()

async function until(what: string, ok: () => boolean): Promise<void> {
  for (let i = 0; i < 80; i++) {
    if (ok()) return
    await new Promise(r => setTimeout(r, 100))
  }
  assert.fail(`timed out: ${what}`)
}

before(() => {
  if (!existsSync(CLI)) throw new Error(`no tmux-workspace at ${CLI}: set TMUX_WORKSPACE_CLI to its cli/tmux-workspace`)
  mkdirSync(proj)
  const git = (...args: string[]) => execFileSync('git', ['-C', proj, ...args], { env })
  execFileSync('git', ['init', '-q', '-b', 'main', proj])
  git('config', 'user.email', 't@t')
  git('config', 'user.name', 't')
  writeFileSync(join(proj, 'a.txt'), 'a\n')
  git('add', '.')
  git('commit', '-q', '-m', 'a')
  t('-f', '/dev/null', 'new-session', '-d', '-s', 'one', '-x', '120', '-y', '30', '-c', dir, 'sleep 600')
  t('new-session', '-d', '-s', 'two', '-x', '120', '-y', '30', '-c', proj, 'sleep 600')
  t('new-window', '-d', '-t', 'two', 'sleep 600')
  a = t('display-message', '-p', '-t', 'one', '#{pane_id}').trim()
  b = t('display-message', '-p', '-t', 'two:0', '#{pane_id}').trim()
  ws('plugin', 'add', ROOT)
  ws('attach', '--main', a, '--agent', 'claude-code')
  ws('attach', '--main', b, '--agent', 'codex')
})

after(() => {
  try {
    t('kill-server')
  } catch {
    // Gone already.
  }
  rmSync(dir, { recursive: true, force: true })
})

test('an agent that starts a turn shows on the other agent\'s border; one only here shows nowhere', async () => {
  ws('event', 'turn.start', '--main', b)
  await until('badge on a', () => badge(a) === 'codex #[fg=blue]◐#[default]')
  assert.equal(badge(b), '', 'claude is only here')
  assert.match(t('display-message', '-p', '-t', a, '#{E:pane-border-format}'), /codex/)
})

test('its turn ended: it waits for you', async () => {
  ws('event', 'turn.end', '--main', b)
  await until('waiting', () => badge(a) === 'codex #[fg=yellow]●#[default]')
})

test('detached, it is gone from the badges', async () => {
  ws('detach', '--main', b)
  await until('gone', () => badge(a) === '')
  ws('attach', '--main', b, '--agent', 'codex')
})

test('the list shows each agent, how it stands and where', async () => {
  ws('event', 'turn.end', '--main', b)
  const pane = t('new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'one', '-e', `XDG_STATE_HOME=${env.XDG_STATE_HOME}`, join(ROOT, 'blocks', 'agents')).trim()
  let screen = ''
  await until('drawn', () => {
    screen = t('capture-pane', '-p', '-t', pane)
    return screen.includes('codex') && screen.includes('claude')
  })
  assert.match(screen, /● codex +proj \(main\) .*waits for you/)
  assert.match(screen, /○ claude/)
  // The one waiting for you comes first.
  assert.ok(screen.indexOf('codex') < screen.indexOf('claude'), screen)
  // Another window of codex's session is the current one: the jump must change it.
  t('select-window', '-t', 'two:1')
  assert.equal(t('display-message', '-p', '-t', b, '#{window_active}').trim(), '0')
  t('send-keys', '-t', pane, 'Enter')
  await until('went to codex', () => t('display-message', '-p', '-t', b, '#{window_active} #{pane_active}').trim() === '1 1')
})

test('n in the list asks for a branch and starts the picked agent there, in a worktree of its own', async () => {
  // An agent run as its own command (`true`): it ends at once, so no real agent starts.
  const c = t('new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'two', '-c', proj, 'sleep 600').trim()
  ws('attach', '--main', c, '--agent', 'true')
  ws('event', 'turn.end', '--main', c)
  const pane = t('new-window', '-d', '-P', '-F', '#{pane_id}', '-t', 'one', '-e', `XDG_STATE_HOME=${env.XDG_STATE_HOME}`, join(ROOT, 'blocks', 'agents')).trim()
  await until('drawn', () => t('capture-pane', '-p', '-t', pane).includes('true'))
  // The two waiting come first, the longest waiting at the top: codex, then true.
  t('send-keys', '-t', pane, 'j')
  t('send-keys', '-t', pane, 'n')
  await until('asks', () => t('capture-pane', '-p', '-t', pane).includes('branch:'))
  t('send-keys', '-t', pane, '-l', 'feat-n')
  t('send-keys', '-t', pane, 'Enter')
  await until('worktree made', () => existsSync(join(dir, 'proj.feat-n', 'a.txt')))
})
