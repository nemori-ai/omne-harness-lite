import { agentBodyContract } from '@omne-harness/agent-contract'
import { agentDefinitionsPoint } from '@omne-harness/agent-cordis-contract/cordis'
import { officialPlugin, type OfficialPlugin } from '@omne-harness/plugin-official/cordis'
import { promptBodyContract, promptCommandsPoint } from '@omne-harness/prompt-command-source'

const agent = (name: string) => ({
  point: agentDefinitionsPoint.name,
  key: name,
  directory: `agents/${name}`,
  contract: agentBodyContract(),
})

export const work: OfficialPlugin = officialPlugin({
  name: 'work',
  summary:
    "Office work the way the user's own organization does it: an agent that works by the rules, models, and systems they brought, one that does a part, and the command /work.",
  root: new URL('../', import.meta.url),
  members: [
    agent('work'),
    agent('work-hand'),
    {
      point: promptCommandsPoint.name,
      key: 'work',
      directory: 'prompts/work',
      contract: promptBodyContract(),
    },
  ],
})
