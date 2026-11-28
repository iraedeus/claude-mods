// Clicks in the agents-map block: what a press of the left button picks, and
// when two presses are a double click. Pure: the block hands it the press, the
// time and where the last drawing put its spots.

import type { Target } from './draw.ts'

/** Two presses on the same cell this close (ms) are a double click. */
export const DOUBLE_CLICK = 400

/** A press that picked something: where, when, and what. */
export type Click = { x: number; y: number; at: number; target: Target }

/**
 * A press at cell `x` of row `y` at `now`. The first press picks what is
 * under it. A second one on the same cell soon after is a double click on what
 * the first picked: the first press moves the cursor, and the redraw may move
 * the node away (the subtasks of the stage fill the panel, the stages scroll),
 * so the cell no longer shows it. `last` is the press to compare the next one
 * with, none after a double click.
 */
export function press(last: Click | undefined, x: number, y: number, now: number, spotAt: (x: number, y: number) => Target | undefined): { target?: Target; double: boolean; last?: Click } {
  if (last !== undefined && last.x === x && last.y === y && now - last.at < DOUBLE_CLICK) return { target: last.target, double: true }
  const target = spotAt(x, y)
  if (target === undefined) return { double: false }
  return { target, double: false, last: { x, y, at: now, target } }
}
