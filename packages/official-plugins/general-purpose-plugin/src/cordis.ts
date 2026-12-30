import { agentBodyContract } from '@omne-harness/agent-contract'
import { agentDefinitionsPoint } from '@omne-harness/agent-cordis-contract/cordis'
import { officialPlugin, type OfficialPlugin } from '@omne-harness/plugin-official/cordis'

export const generalPurpose: OfficialPlugin = officialPlugin({
  name: 'general-purpose',
  summary: 'The agent for any work a person brings, with every official tool and skill at hand.',
  root: new URL('../', import.meta.url),
  members: [
    {
      point: agentDefinitionsPoint.name,
      key: 'general-purpose',
      directory: 'agents/general-purpose',
      contract: agentBodyContract(),
    },
  ],
})
