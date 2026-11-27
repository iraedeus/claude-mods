export type GitMapView = {
  /** Selected commit hash; null means "HEAD" until the graph loads. */
  selected: string | null
  zoom: 'all' | 'compact'
  isDetailsOpen: boolean
  isHelpOpen: boolean
}

/** Whether the fallback pane is up (the tmux popup keeps its own state). */
export type GitMapMode = 'closed' | 'pane'

/** A window's body size, as the workspace mod draws it. */
export type GitMapWorkspaceSize = { columns: number; rows: number }

/** One styled run of text in the workspace window. */
export type GitMapWorkspaceSpan = { t: string; c?: string; b?: 1; d?: 1; i?: 1 }

declare module 'claude-code' {
  interface PluginState {
    'git-map': {
      /** Bumped whenever the loaded graph or a commit's details change. */
      rev: number
      view: Shaped<GitMapView>
      mode: Shaped<GitMapMode>
    }
    /** The workspace mod's: git-map reads what it writes there. */
    workspace: {
      sizes: Record<string, GitMapWorkspaceSize>
      press: { seq: number; window: string; key: string } | null
    }
  }
}
