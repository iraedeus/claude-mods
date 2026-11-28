// The works of a repository's `.agents`: each folder with a plan, a general
// plan, or stage folders `NN-*` with plans. A work's stages come from its
// general plan and from its stage folders together; each stage gets the
// subtasks and layers of its own plan. Reads files and asks git; the text is
// read by plans.ts.

import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'

import { type Layer, parseGeneralPlan, parseStagePlan, type StagePlan, type StatusField, type Subtask } from './plans.ts'

export type Stage = {
  id: string
  name?: string
  title: string
  /** The stage's heading in the general plan. */
  line?: number
  /** The stage's own plan, when it has one. */
  plan?: string
  status: StatusField
  deps: string[]
  subtasks: Subtask[]
  layers: Layer[]
}

export type Work = { name: string; dir: string; title?: string; generalPlan?: string; stages: Stage[] }

const STAGE_DIR = /^(\d{2})-/

function read(path: string): string | undefined {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return undefined
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

function list(dir: string): string[] {
  try {
    return readdirSync(dir).sort()
  } catch {
    return []
  }
}

/** The stage folders of a work: `NN-*` with a plan in them. */
function stageDirs(dir: string): string[] {
  return list(dir).filter(n => STAGE_DIR.test(n) && isFile(join(dir, n, 'plan.md')))
}

/** The works of the repository at `root`, as folders, by name. */
export function findWorks(root: string): string[] {
  const agents = join(root, '.agents')
  return list(agents)
    .map(n => join(agents, n))
    .filter(d => isDir(d) && (isFile(join(d, 'plan.md')) || isFile(join(d, 'general-plan.md')) || stageDirs(d).length > 0))
}

/**
 * The work's general plan: its own `general-plan.md`, or else the one at the
 * root of the repository when that one names a stage folder of the work, as
 * plans written before the skills kept them in the work's folder did.
 */
function generalPlanOf(root: string, dir: string, stages: readonly string[]): string | undefined {
  const own = join(dir, 'general-plan.md')
  if (isFile(own)) return own
  const atRoot = join(root, 'general-plan.md')
  const text = read(atRoot)
  return text !== undefined && stages.some(n => text.includes(n)) ? atRoot : undefined
}

const ACTIVE: readonly string[] = ['spec', 'in_progress', 'done']

/**
 * A stage's status when the general plan gives none: its plan's, or planned
 * when it has a plan, waiting when not. Work begun in its subtasks makes a
 * stage that is not yet done in progress. A stage that is done has done its
 * subtasks: those still waiting in its plan were never marked, as plans from
 * before the format did not.
 */
function stageStatus(given: StatusField | undefined, plan: StagePlan | undefined): StatusField {
  const status = given ?? plan?.status ?? { status: plan === undefined ? 'waiting' : 'planned' }
  const begun = plan?.subtasks.some(t => ACTIVE.includes(t.status.status)) ?? false
  return begun && ['waiting', 'planned', 'spec'].includes(status.status) ? { ...status, status: 'in_progress' } : status
}

/** Marks each status whose commit the repository lacks. Without git, marks none. */
function lookUpCommits(root: string, statuses: StatusField[]): StatusField[] {
  const hashes = [...new Set(statuses.flatMap(s => (s.commit === undefined ? [] : [s.commit])))]
  if (hashes.length === 0) return statuses
  let missing: Set<string>
  try {
    const out = execFileSync('git', ['-C', root, 'cat-file', '--batch-check'], { input: `${hashes.join('\n')}\n`, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] })
    missing = new Set(out.split('\n').filter(l => / (missing|ambiguous)$/.test(l)).map(l => l.split(' ')[0] ?? ''))
  } catch {
    return statuses
  }
  return statuses.map(s => (s.commit !== undefined && missing.has(s.commit) ? { ...s, missing: true } : s))
}

/** The work in folder `dir` of the repository at `root`. */
export function loadWork(root: string, dir: string): Work {
  const name = basename(dir)
  const dirs = stageDirs(dir)
  const generalPlan = generalPlanOf(root, dir, dirs)
  const general = generalPlan === undefined ? undefined : parseGeneralPlan(read(generalPlan) ?? '')
  const planned = general?.stages ?? []
  const ids = [...new Set([...planned.map(s => s.id), ...dirs.map(n => n.slice(0, 2))])].sort()
  const stages: Stage[] = ids.map((id, i) => {
    const given = planned.find(s => s.id === id)
    const folder = dirs.find(n => n === given?.name) ?? dirs.find(n => n.startsWith(`${id}-`))
    const plan = folder === undefined ? undefined : join(dir, folder, 'plan.md')
    const own = plan === undefined ? undefined : parseStagePlan(read(plan) ?? '')
    const before = ids[i - 1]
    const stageName = given?.name ?? folder
    const status = stageStatus(given?.status, own)
    return {
      id,
      ...(stageName === undefined ? {} : { name: stageName }),
      title: given?.title || own?.title || folder || id,
      ...(given === undefined ? {} : { line: given.line }),
      ...(plan === undefined ? {} : { plan }),
      status,
      deps: given?.deps ?? (before === undefined ? [] : [before]),
      subtasks: (own?.subtasks ?? []).map(t => (status.status === 'done' && t.status.status === 'waiting' ? { ...t, status: { status: 'done' as const } } : t)),
      layers: own?.layers ?? [],
    }
  })
  const single = join(dir, 'plan.md')
  if (stages.length === 0 && isFile(single)) {
    const own = parseStagePlan(read(single) ?? '')
    stages.push({ id: '', name, title: own.title ?? name, plan: single, status: stageStatus(undefined, own), deps: [], subtasks: own.subtasks, layers: own.layers })
  }

  const statuses = lookUpCommits(root, stages.flatMap(s => [s.status, ...s.subtasks.map(t => t.status)]))
  let at = 0
  for (const s of stages) {
    s.status = statuses[at++] ?? s.status
    s.subtasks = s.subtasks.map(t => ({ ...t, status: statuses[at++] ?? t.status }))
  }
  return { name, dir, ...(general?.title === undefined ? {} : { title: general.title }), ...(generalPlan === undefined ? {} : { generalPlan }), stages }
}

/** Every work of the repository at `root`. */
export function loadWorks(root: string): Work[] {
  return findWorks(root).map(d => loadWork(root, d))
}
