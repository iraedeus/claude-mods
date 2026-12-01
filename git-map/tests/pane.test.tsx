import { expect, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

const BESIDE = {
  plugin: 'git-map',
  component: 'BesidePrompt',
  requestId: 'beside',
  props: { maxColumns: 20, floatRows: 40, floatColumns: 160, isWorking: false, view: {} },
} as const

const PANE = {
  plugin: 'git-map',
  component: 'Pane',
  requestId: 'git-map',
  props: {
    title: 'git-map',
    isFocused: true,
    bodyColumns: 80,
    placement: 'inline',
    scroll: { offset: 0, bodyRows: 24 },
    view: {},
  },
} as const

const GIT: Record<string, string> = {
  'rev-parse --path-format=absolute': '/work/demo\n/work/demo/.git\n/work/demo/.git\n',
  'rev-parse -q': 'E\n',
  'symbolic-ref -q --short refs/remotes/origin/HEAD': 'origin/main\n',
  'symbolic-ref -q': 'feat-1\n',
  'for-each-ref --format=%(refname:short)': 'feat-1\t3 0\nfeat-2\t2 1\nmain\t0 0\n',
  'for-each-ref': [
    'E\trefs/heads/feat-1\t[ahead 2]\torigin/feat-1\t',
    'C\trefs/heads/feat-2\t\t\t',
    'A\trefs/heads/main\t\torigin/main\t',
    'A\trefs/remotes/origin/main\t\t\t',
    'C\trefs/tags/v0.1\t\t\t',
  ].join('\n'),
  'status': ' M README.md\n',
  'log': [
    'E\tD\t1000\tada@x\tAdd pair evaluation',
    'D\tB\t1000\tada@x\tComponent table',
    'C\tB\t1000\tada@x\tSklearn partitioner',
    'B\tA\t1000\tada@x\tWire initializers',
    'A\t\t1000\tada@x\tInitial commit',
  ].join('\n'),
  'show -s': 'E\x1fD\x1fAda\x1f2026-11-27 17:00\x1f2 hours ago\x1fAdd pair evaluation\x1f\n',
  'show --numstat': '3\t0\tsrc/eval.py\0',
}

function answer(argv: readonly string[]): string {
  const line = argv.slice(1).filter(a => a !== '--no-optional-locks').join(' ')
  const key = Object.keys(GIT).find(k => line.startsWith(k))
  return key === undefined ? '' : (GIT[key] ?? '')
}

type Hook = Parameters<TestBody>[1]

// The test environment has timers; the mod's types (no DOM, no Node) do not name them.
declare const setTimeout: (fn: (value?: unknown) => void, ms: number) => unknown

function engine(on: Hook, fills: string[]) {
  on('command.register', () => ({ value: { command: 'gitmap' } }))
  on('session.cwd', () => ({ value: '/work/demo' }))
  on('process.run', (_, e) => ({
    value: {
      exitCode: 0,
      stdout: answer(e.argv),
      stderr: '',
      isStdoutTruncated: false,
      isStderrTruncated: false,
    },
  }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 1, isLink: false } }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.close', () => ({ value: undefined }))
  on('clock.every', () => ({ value: undefined }))
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.fill', (_, e) => {
    fills.push(e.text)
    return { isFilled: true }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))
}

function gitmap(isFullscreen: boolean) {
  return {
    command: 'gitmap',
    args: '',
    origin: { kind: 'composer' as const },
    presentation: { isFullscreen, columns: 160 },
  }
}

test('/gitmap opens the map in a pane and answers its keys', async ($, on) => {
  const fills: string[] = []
  engine(on, fills)
  await $.session.start({ cwd: '/work/demo', surface: 'terminal', isInteractive: true })
  await $.command.run(gitmap(true))

  const ui = await $.ui.mount({ ...PANE, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Add pair evaluation.*\[feat-1\]\* ↑2/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Sklearn partitioner.*\[feat-2\] main↓1 <v0.1>/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /Initial commit.*\[main\]$/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /├─╯/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /~1/ })).toBeDefined()

  await ui.press({ key: 'key-j' })
  await ui.press({ key: 'key-k' })
  await ui.press({ key: 'key-b' })
  expect(fills).toEqual(['feat-1 '])

  await ui.press({ key: 'key-o' })
  expect(await ui.find({ type: 'Text', text: /1 file  \+3 −0/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /\+3 −0  src\/eval\.py/ })).toBeDefined()

  await ui.press({ key: 'key-f' })
  await ui.press({ key: 'key-v' })
  await ui.press({ key: 'key-j' })
  await ui.press({ key: 'key-i' })
  expect(fills).toEqual(['feat-1 ', 'src/eval.py ', 'D..E '])
  expect(await ui.find({ type: 'Text', text: /mark E/ })).toBeDefined()
  await ui.press({ key: 'key-x' })
  expect(await ui.find({ type: 'Text', text: /mark E/ })).toBeUndefined()

  await ui.press({ key: 'key-s' })
  expect(await ui.find({ type: 'Input' })).toBeDefined()

  await ui.press({ key: 'key-z' })
  expect(await ui.find({ type: 'Text', text: /branches only/ })).toBeDefined()

  await ui.press({ key: 'key-h' })
  expect(await ui.find({ type: 'Text', text: /back to HEAD/ })).toBeDefined()
  await ui.unmount()
})

test('the float beside the prompt stays empty: the map is a pane', async ($, on) => {
  engine(on, [])
  await $.session.start({ cwd: '/work/demo', surface: 'terminal', isInteractive: true })
  await $.command.run(gitmap(true))

  const beside = await $.ui.mount({ ...BESIDE, surface: 'terminal' })
  expect(await beside.find({ type: 'Client' })).toBeUndefined()
  await beside.unmount()
})

/**
 * Starts a session in tmux pane %7, with a workspace bound (`@ws-cli`) or
 * not, and with `TMUX_WORKSPACE` set or not; answers every command run.
 */
async function startInTmux($: Parameters<TestBody>[0], on: Hook, ws: { isBound: boolean; isStarted: boolean }): Promise<string[][]> {
  const runs: string[][] = []
  const shell = (argv: readonly string[]): string => {
    const script = argv[2] ?? ''
    if (script.includes('@ws-cli')) return ws.isBound ? '/ws/cli\n' : '\n'
    if (script.includes('TMUX_WORKSPACE')) return ws.isStarted ? '1\n' : ''
    if (script.includes('TMUX_PANE')) return '/tmp/tmux-1000/default,1,0\n%7\n/usr/bin/node\n/dev/pts/3\n'
    return ''
  }
  on('process.run', (_, e) => {
    runs.push([...e.argv])
    const stdout = e.argv[0] === 'sh' ? shell(e.argv) : answer(e.argv)
    return { value: { exitCode: 0, stdout, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('command.register', () => ({ value: { command: 'gitmap' } }))
  on('session.cwd', () => ({ value: '/work/demo' }))
  on('fs.stat', () => ({ value: { kind: 'file', size: 1, mtimeMs: 1, isLink: false } }))
  on('ui.panes', () => ({ value: [] }))
  on('store.get', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.call', () => ({ result: {} }))

  await $.session.start({ cwd: '/work/demo', surface: 'terminal', isInteractive: true })
  // session.start decides on the mini-map in the background: wait for it to ask about tmux.
  for (let i = 0; i < 100 && !runs.some(argv => (argv[2] ?? '').includes('TMUX_PANE')); i++) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  await new Promise(resolve => setTimeout(resolve, 50))
  return runs
}

const opensMini = (runs: string[][]): boolean => runs.some(argv => argv.some(a => a.endsWith('minimap.ts')))

test('with a tmux workspace bound, a git command tells it and no mini-map opens', async ($, on) => {
  const runs = await startInTmux($, on, { isBound: true, isStarted: false })
  await $.tool.call({ tool: 'Bash', command: 'git commit -m x' })

  expect(runs).toContainEqual(['sh', '/ws/cli', 'event', 'git.change', '--main', '%7'])
  expect(opensMini(runs)).toBe(false)
})

test('in a session tmux-workspace started, no mini-map opens though the workspace is not bound yet', async ($, on) => {
  expect(opensMini(await startInTmux($, on, { isBound: false, isStarted: true }))).toBe(false)
})

test('in tmux with no workspace, the mini-map opens', async ($, on) => {
  expect(opensMini(await startInTmux($, on, { isBound: false, isStarted: false }))).toBe(true)
})
