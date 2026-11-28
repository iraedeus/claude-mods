// The graph of a work's stages or of a stage's subtasks, as the panel draws
// it: each node with only the dependencies that no other of its dependencies
// brings, its state to show, and its level, the row (or column) it goes on.
// Pure.

import type { StatusField } from './plans.ts'

/** A stage or a subtask, as the graph takes it. */
export type Item = { id: string; title: string; status: StatusField; deps: readonly string[]; layer?: number }

/** What the panel shows of a node's status: ready is waiting with nothing left to wait for. */
export type State = 'done' | 'in_progress' | 'ready' | 'waiting' | 'cancelled'

export type Node = Item & {
  state: State
  /** Its dependencies that no other of them brings: the edges drawn. */
  parents: string[]
  level: number
}

export type Graph = { nodes: Node[]; levels: Node[][] }

const SETTLED: readonly string[] = ['done', 'cancelled']

function stateOf(item: Item, byId: ReadonlyMap<string, Item>): State {
  const s = item.status.status
  if (s === 'done' || s === 'cancelled' || s === 'in_progress') return s
  return item.deps.every(d => SETTLED.includes(byId.get(d)?.status.status ?? 'done')) ? 'ready' : 'waiting'
}

/**
 * The graph of `items`, in their order. Layers are barriers: a node of layer
 * N+1 comes below every node of layer N. A node in no layer takes the latest
 * layer of its dependencies, or the first. Without layers there are none.
 */
export function graph(items: readonly Item[]): Graph {
  const byId = new Map(items.map(i => [i.id, i]))
  const deps = new Map(items.map(i => [i.id, [...new Set(i.deps)].filter(d => byId.has(d) && d !== i.id)]))

  // What a node depends on, directly or not; a cycle is cut where it closes.
  const ancestors = new Map<string, Set<string>>()
  const visiting = new Set<string>()
  const ancestorsOf = (id: string): Set<string> => {
    const known = ancestors.get(id)
    if (known !== undefined) return known
    if (visiting.has(id)) return new Set()
    visiting.add(id)
    const out = new Set<string>()
    for (const d of deps.get(id) ?? []) {
      out.add(d)
      for (const a of ancestorsOf(d)) out.add(a)
    }
    visiting.delete(id)
    ancestors.set(id, out)
    return out
  }
  const parents = (id: string): string[] => {
    const ds = deps.get(id) ?? []
    return ds.filter(d => !ds.some(o => o !== d && ancestorsOf(o).has(d)))
  }

  const hasLayers = items.some(i => i.layer !== undefined)
  const first = Math.min(...items.flatMap(i => (i.layer === undefined ? [] : [i.layer])))
  const layer = new Map<string, number>()
  const layerOf = (id: string, seen = new Set<string>()): number | undefined => {
    if (!hasLayers) return undefined
    const given = byId.get(id)?.layer ?? layer.get(id)
    if (given !== undefined) return given
    if (seen.has(id)) return first
    seen.add(id)
    const fromDeps = Math.max(first, ...(deps.get(id) ?? []).map(d => layerOf(d, seen) ?? first))
    layer.set(id, fromDeps)
    return fromDeps
  }

  const level = new Map<string, number>()
  const leveling = new Set<string>()
  const levelOf = (id: string): number => {
    const known = level.get(id)
    if (known !== undefined) return known
    if (leveling.has(id)) return 0
    leveling.add(id)
    const own = layerOf(id)
    const barrier =
      own === undefined
        ? 0
        : Math.max(0, ...items.filter(i => (layerOf(i.id) ?? first) < own && level.has(i.id)).map(i => (level.get(i.id) ?? 0) + 1))
    const after = Math.max(barrier, ...(deps.get(id) ?? []).map(d => levelOf(d) + 1))
    leveling.delete(id)
    level.set(id, after)
    return after
  }
  const order = [...items].sort((a, b) => (layerOf(a.id) ?? 0) - (layerOf(b.id) ?? 0))
  for (const i of order) levelOf(i.id)

  const nodes: Node[] = items.map(i => {
    const l = layerOf(i.id)
    return { ...i, ...(l === undefined ? {} : { layer: l }), state: stateOf(i, byId), parents: parents(i.id), level: level.get(i.id) ?? 0 }
  })
  const levels: Node[][] = []
  for (const n of nodes) (levels[n.level] ??= []).push(n)
  return { nodes, levels: levels.filter(l => l !== undefined) }
}
