import { expect, test } from 'claude-code/testing'

import { workOf } from './work'

test('a file under .agents/<work>/ belongs to that work: its folder', () => {
  expect(workOf({ file_path: '/r/.agents/initializers/06-wrappers/plan.md' })).toBe('/r/.agents/initializers')
  expect(workOf({ file_path: '/r/.agents/agents-map/general-plan.md' })).toBe('/r/.agents/agents-map')
  expect(workOf({ notebook_path: '/r/.agents/w/probe.ipynb' })).toBe('/r/.agents/w')
})

test('a file elsewhere, a relative path, the .agents folder itself or odd input belong to none', () => {
  expect(workOf({ file_path: '/r/src/main.ts' })).toBe(undefined)
  expect(workOf({ file_path: '.agents/w/plan.md' })).toBe(undefined)
  expect(workOf({ file_path: '/r/.agents/README.md' })).toBe(undefined)
  expect(workOf({ file_path: 42 })).toBe(undefined)
  expect(workOf(null)).toBe(undefined)
})
