import { agentBodyContract, workflowBodyContract } from '@omne-harness/agent-contract'
import { agentDefinitionsPoint } from '@omne-harness/agent-cordis-contract/cordis'
import { dispatchWorkflowsPoint } from '@omne-harness/dispatch-cordis-contract/cordis'
import { WORKFLOW_DEFINITION_RULES } from '@omne-harness/dispatch-tools'
import { officialPlugin, type OfficialPlugin } from '@omne-harness/plugin-official/cordis'
import { promptBodyContract, promptCommandsPoint } from '@omne-harness/prompt-command-source'
import { skillBodyContract } from '@omne-harness/skill-contract'
import { skillSkillsPoint } from '@omne-harness/skill-cordis-contract/cordis'

const skill = (name: string) => ({
  point: skillSkillsPoint.name,
  key: name,
  directory: `skills/${name}`,
  contract: skillBodyContract(),
})

/** The map, then one for each decision an inquiry comes to. */
const SKILLS = [
  'deep-research',
  'research-question',
  'research-sources',
  'research-coverage',
  'research-evidence',
  'research-judgment',
  'research-check',
  'research-report',
  'research-design',
]

export const deepResearch: OfficialPlugin = officialPlugin({
  name: 'deep-research',
  summary:
    'Research in depth: an agent, the method as skills, a workflow that researches parts at the same time and checks them, and the command /deep-research.',
  root: new URL('../', import.meta.url),
  members: [
    {
      point: agentDefinitionsPoint.name,
      key: 'deep-research',
      directory: 'agents/deep-research',
      contract: agentBodyContract(),
    },
    ...SKILLS.map(skill),
    {
      point: dispatchWorkflowsPoint.name,
      key: 'deep-research',
      directory: 'workflows/deep-research',
      contract: workflowBodyContract(WORKFLOW_DEFINITION_RULES),
    },
    {
      point: promptCommandsPoint.name,
      key: 'deep-research',
      directory: 'prompts/deep-research',
      contract: promptBodyContract(),
    },
  ],
})
