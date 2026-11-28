// Which work, stage and node the panel opens on: the work pinned by hand, else
// the one the agent handed over, else the one the branch names, else the one
// whose plans changed last; the first stage in progress, or else the first not
// done; the node in progress, or else the first ready. Pure.

import type { State } from './graph.ts'
import type { Stage, Work } from './works.ts'

export type WorkHints = {
  /** The folder of the work pinned by hand. */
  pinned?: string
  /** The folder of the work the agent last read or changed a file of, as its adapter handed it over. */
  agent?: string
  branch?: string
  /** When the work's plans last changed, in ms. */
  changed?: (w: Work) => number
}

/** How well a branch names a work: 2 whole, 1 by a word of 4 letters or more it starts with, 0 not. */
function branchScore(branch: string, name: string): number {
  if (branch.includes(name)) return 2
  return branch.split(/[/_.-]+/).some(word => word.length >= 4 && name.startsWith(word)) ? 1 : 0
}

export function chooseWork(works: readonly Work[], hints: WorkHints): Work | undefined {
  const pinned = works.find(w => w.dir === hints.pinned)
  if (pinned !== undefined) return pinned
  const followed = works.find(w => w.dir === hints.agent)
  if (followed !== undefined) return followed
  if (hints.branch !== undefined) {
    const branch = hints.branch
    const scored = works.map(w => ({ w, score: branchScore(branch, w.name) })).filter(s => s.score > 0)
    const best = Math.max(0, ...scored.map(s => s.score))
    const byBranch = scored.find(s => s.score === best)?.w
    if (byBranch !== undefined) return byBranch
  }
  if (hints.changed !== undefined) {
    const changed = hints.changed
    return works.reduce<Work | undefined>((best, w) => (best === undefined || changed(w) > changed(best) ? w : best), undefined)
  }
  return works[0]
}

export function currentStage(work: Work): Stage | undefined {
  return (
    work.stages.find(s => s.status.status === 'in_progress') ??
    work.stages.find(s => s.status.status !== 'done' && s.status.status !== 'cancelled') ??
    work.stages.at(-1)
  )
}

/** The node to put the cursor on, in the order of the drawing. */
export function currentNode<T extends { state: State }>(nodes: readonly T[]): T | undefined {
  return nodes.find(n => n.state === 'in_progress') ?? nodes.find(n => n.state === 'ready') ?? nodes.find(n => n.state === 'waiting') ?? nodes.at(-1)
}
