// `$.workspace` as git-map calls it. The workspace mod adds the noun and its
// contract declares it; git-map only calls it, inside a try, so the noun's
// type lives here and not in git-map's own contract.

import type { GitMapWorkspaceSize, GitMapWorkspaceSpan } from '../types'

/**
 * The part of the workspace mod's protocol git-map speaks: the workspace mod
 * adds it to `$` and owns its values; without that mod a call throws.
 */
type GitMapWorkspace = {
  publish: (e: {
    id: string
    title: string
    lines: GitMapWorkspaceSpan[][]
    badge?: GitMapWorkspaceSpan[]
    keys?: { key: string; label: string }[]
    order?: number
    weight?: number
    maxRows?: number
  }) => Promise<{ size: GitMapWorkspaceSize | null }>
}

declare module 'claude-code' {
  interface EngineInterface {
    workspace: GitMapWorkspace
  }
}
