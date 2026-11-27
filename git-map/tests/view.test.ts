import { expect, test } from 'claude-code/testing'

import { terminalColor } from '../hooks/view'

test('in Claude Code the colors are the terminal palette, not the theme', async () => {
  expect(terminalColor('suggestion')).toBe('blue')
  expect(terminalColor('success')).toBe('green')
  expect(terminalColor('warning')).toBe('yellow')
  expect(terminalColor('claude')).toBe('redBright')
  expect(terminalColor('inactive')).toBe('gray')
  // A name already the terminal's, or one the map does not know, passes.
  expect(terminalColor('cyan')).toBe('cyan')
  expect(terminalColor(undefined)).toBeUndefined()
})
