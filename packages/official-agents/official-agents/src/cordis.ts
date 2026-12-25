import { agentBodyContract } from '@omne-harness/agent-contract'
import { agentDefinitionsPoint } from '@omne-harness/agent-cordis-contract/cordis'
import { officialPlugin, type OfficialPlugin } from '@omne-harness/plugin-official/cordis'

const definition = (name: string) => ({
  point: agentDefinitionsPoint.name,
  key: name,
  directory: `agents/${name}`,
  contract: agentBodyContract(),
})

export const officialAgents: OfficialPlugin = officialPlugin({
  name: 'official-agents',
  summary:
    'The two agents a person can start with: general-purpose for any work, coding for software.',
  root: new URL('../', import.meta.url),
  members: [definition('general-purpose'), definition('coding')],
})
