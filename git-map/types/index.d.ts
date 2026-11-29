export type GitMapView = {
  /** Selected commit hash; null means "HEAD" until the graph loads. */
  selected: string | null
  zoom: 'all' | 'compact'
  isDetailsOpen: boolean
  isHelpOpen: boolean
  /** The search over subjects and hashes; null while none. */
  search: { query: string; isTyping: boolean } | null
  /** The commit marked with `v`, the start of the range `i` types. */
  mark: string | null
}

/** Whether the fallback pane is up (the tmux popup keeps its own state). */
export type GitMapMode = 'closed' | 'pane'

declare module 'claude-code' {
  interface PluginState {
    'git-map': {
      /** Bumped whenever the loaded graph or a commit's details change. */
      rev: number
      view: Shaped<GitMapView>
      mode: Shaped<GitMapMode>
    }
  }
}
