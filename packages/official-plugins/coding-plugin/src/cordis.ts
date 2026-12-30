import { agentBodyContract } from '@omne-harness/agent-contract'
import { agentDefinitionsPoint } from '@omne-harness/agent-cordis-contract/cordis'
import { officialPlugin, type OfficialPlugin } from '@omne-harness/plugin-official/cordis'

export const coding: OfficialPlugin = officialPlugin({
  name: 'coding',
  summary: 'The agent for software: it reads, changes, runs, and checks code.',
  root: new URL('../', import.meta.url),
  members: [
    {
      point: agentDefinitionsPoint.name,
      key: 'coding',
      directory: 'agents/coding',
      contract: agentBodyContract(),
    },
  ],
})
