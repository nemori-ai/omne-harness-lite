import { agentBodyContract } from '@omne-harness/agent-contract'
import { agentDefinitionsPoint } from '@omne-harness/agent-cordis-contract/cordis'
import { officialPlugin, type OfficialPlugin } from '@omne-harness/plugin-official/cordis'
import { promptBodyContract, promptCommandsPoint } from '@omne-harness/prompt-command-source'
import { skillBodyContract } from '@omne-harness/skill-contract'
import { skillSkillsPoint } from '@omne-harness/skill-cordis-contract/cordis'

const agent = (name: string) => ({
  point: agentDefinitionsPoint.name,
  key: name,
  directory: `agents/${name}`,
  contract: agentBodyContract(),
})
const command = (name: string) => ({
  point: promptCommandsPoint.name,
  key: name,
  directory: `prompts/${name}`,
  contract: promptBodyContract(),
})

export const work: OfficialPlugin = officialPlugin({
  name: 'work',
  summary:
    "Office work the way the user's own organization does it: an agent that works by the rules, models, and systems they brought, one that does a part, the command /work, and /work-setup to bring those in.",
  root: new URL('../', import.meta.url),
  members: [
    agent('work'),
    agent('work-hand'),
    command('work'),
    command('work-setup'),
    {
      point: skillSkillsPoint.name,
      key: 'work-setup',
      directory: 'skills/work-setup',
      contract: skillBodyContract(),
    },
  ],
})
