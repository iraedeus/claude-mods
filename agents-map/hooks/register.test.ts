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

test('in tmux with a workspace, a session adds agents-map to it, from the plugin\'s folder', async ($, on) => {
  const runs = engine(on)
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  await new Promise(resolve => setTimeout(resolve, 50))
  const adds = ws(runs).filter(w => w[0] === 'plugin')
  expect(adds.length).toBe(1)
  expect(adds[0]?.slice(0, 2)).toEqual(['plugin', 'add'])
  // The folder Claude Code keeps the plugin in: $.plugin.root, which the test's own $ does not carry.
  expect(String(adds[0]?.[2] ?? '').length > 0).toBe(true)
})

test('reading or editing a file of a work in .agents hands the work over, once while it stays the same', async ($, on) => {
  const runs = engine(on)
  const call = (tool: string, path: string, n: number) =>
    $.classic.PostToolUse({ tool_name: tool, tool_input: { file_path: path }, tool_response: {}, tool_use_id: `w-${n}` })
  await call('Read', '/r/.agents/initializers/06-wrappers/plan.md', 1)
  await call('Edit', '/r/.agents/initializers/general-plan.md', 2)
  await call('Read', '/r/src/main.ts', 3)
  await call('Write', '/r/.agents/agents-map/02-parser/plan.md', 4)
  expect(ws(runs)).toEqual([
    ['set', '--main', '%7', '--set', 'work=/r/.agents/initializers'],
    ['set', '--main', '%7', '--set', 'work=/r/.agents/agents-map'],
  ])
})

test('outside tmux nothing runs', async ($, on) => {
  const runs = engine(on, '')
  await $.session.start({ cwd: '/w', surface: 'terminal', isInteractive: true })
  await $.classic.PostToolUse({ tool_name: 'Read', tool_input: { file_path: '/r/.agents/x/plan.md' }, tool_response: {}, tool_use_id: 'o-1' })
  await new Promise(resolve => setTimeout(resolve, 50))
  expect(ws(runs)).toEqual([])
})
