import assert from 'node:assert/strict'
import { test } from 'node:test'

import { press } from '../src/clicks.ts'
import type { Target } from '../src/draw.ts'

const at = (spots: Record<string, Target>) => (x: number, y: number) => spots[`${x},${y}`]

test('a press picks what it lands on; on nothing it picks nothing', () => {
  assert.deepEqual(press(undefined, 3, 11, 1000, at({ '3,11': { stage: '06' } })), {
    target: { stage: '06' },
    double: false,
    last: { x: 3, y: 11, at: 1000, target: { stage: '06' } },
  })
  assert.deepEqual(press(undefined, 3, 11, 1000, at({})), { double: false })
})

test('a second press on the same cell soon after opens what the first picked, though the redraw moved it away', () => {
  const first = press(undefined, 3, 11, 1000, at({ '3,11': { stage: '06' } }))
  // The click put the cursor on stage 06: its subtasks fill the panel, the stages scroll, row 11 is a rule now.
  assert.deepEqual(press(first.last, 3, 11, 1250, at({ '3,8': { stage: '06' } })), { target: { stage: '06' }, double: true })
})

test('too late, or on another cell, the second press is a click of its own', () => {
  const first = press(undefined, 3, 11, 1000, at({ '3,11': { stage: '06' } }))
  assert.equal(press(first.last, 3, 11, 1500, at({ '3,11': { stage: '07' } })).double, false)
  assert.deepEqual(press(first.last, 3, 12, 1100, at({ '3,12': { stage: '07' } })).target, { stage: '07' })
  assert.equal(press(first.last, 3, 12, 1100, at({ '3,12': { stage: '07' } })).double, false)
})

test('a third press after a double click starts over', () => {
  const first = press(undefined, 3, 11, 1000, at({ '3,11': { stage: '06' } }))
  const second = press(first.last, 3, 11, 1200, at({}))
  assert.equal(second.last, undefined)
  assert.equal(press(second.last, 3, 11, 1300, at({ '3,11': { stage: '06' } })).double, false)
})
