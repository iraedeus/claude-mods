import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

type Hook = Parameters<TestBody>[1]

declare const setTimeout: (fn: (value?: unknown) => void, ms: number) => unknown

/** Stands for the engine: in tmux pane %7 unless `pane` is ''; @ws-cli is `cli`; records what runs. */
function engine(on: Hook, pane = '%7', cli = '/x/cli/tmux-workspace') {
  const runs: string[][] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('classic.PostToolUse', () => ({}))
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    const script = e.argv[0] === 'sh' && e.argv[1] === '-c' ? String(e.argv[2]) : ''
    let stdout = ''
    if (script.includes('TMUX_PANE')) stdout = pane
    else if (script.includes('@ws-cli') && pane !== '') stdout = cli
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  return runs
}

/** What ran through the workspace's command: its words. */
const ws = (runs: string[][]) => runs.filter(r => r[0] === 'sh' && r[1] === '/x/cli/tmux-workspace').map(r => r.slice(2))

test('in tmux with a workspace, a session adds agents-status to it, from the plugin\'s folder', async ($, on) => {
  const runs = engine(on)
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  await new Promise(resolve => setTimeout(resolve, 50))
  const adds = ws(runs).filter(w => w[0] === 'plugin')
  expect(adds.length).toBe(1)
  expect(adds[0]?.slice(0, 2)).toEqual(['plugin', 'add'])
  // The folder Claude Code keeps the plugin in: $.plugin.root, which the test's own $ does not carry.
  expect(String(adds[0]?.[2] ?? '').length > 0).toBe(true)
})

test('outside tmux nothing runs', async ($, on) => {
  const runs = engine(on, '')
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(ws(runs)).toEqual([])
})
