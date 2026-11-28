// The hook: after each event, every agent's pane gets its badge, the other
// agents that work or wait for you; a pane with none gets none.
//
//   update.ts

import { badgeFor } from './badge.ts'
import { agentPanes, agentsNow, tmux } from './server.ts'

const agents = agentsNow()
for (const { pane } of agentPanes()) {
  const badge = badgeFor(agents, pane, true)
  if (badge === '') tmux(['set-option', '-p', '-u', '-t', pane, '@ws-badge'])
  else tmux(['set-option', '-p', '-t', pane, '@ws-badge', badge])
}
