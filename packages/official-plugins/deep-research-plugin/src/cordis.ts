import type { Context } from '@deepseek-ai/cordis'
import { agentBodyContract } from '@omne-harness/agent-contract'
import { agentDefinitionsPoint } from '@omne-harness/agent-cordis-contract/cordis'
import { independentSettingsKey } from '@omne-harness/assets-cordis-contract'
import { INDEPENDENT_SETTINGS_POINT } from '@omne-harness/assets-cordis-contract/cordis'
import { loopExtensionBodyContract } from '@omne-harness/loop-extension-contract'
import {
  LOOP_EXTENSION_BUILTINS_POINT,
  loopExtensionBuiltinsKey,
  loopExtensionsPoint,
} from '@omne-harness/loop-extension-cordis-contract/cordis'
import {
  officialPlugin,
  type OfficialItem,
  type OfficialPlugin,
} from '@omne-harness/plugin-official/cordis'
import { promptBodyContract, promptCommandsPoint } from '@omne-harness/prompt-command-source'
import {
  SESSION_CONTEXT_BLOCKS_POINT,
  sessionContextBlocksKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { settingsKeyOf } from '@omne-harness/settings'
import { skillBodyContract } from '@omne-harness/skill-contract'
import { skillSkillsPoint } from '@omne-harness/skill-cordis-contract/cordis'
import { RESEARCHER, reportSettings } from './settings.ts'
import { WRITE_FIRST, writeFirst } from './write-first.ts'
import { WEB_PAGE_BLOCK, webPageBlock, type ResearchHost } from './web-page.ts'

export { reportSettings, WEB_PAGE } from './settings.ts'
export type { ResearchHost, SessionAsking } from './web-page.ts'

const agent = (name: string) => ({
  point: agentDefinitionsPoint.name,
  key: name,
  directory: `agents/${name}`,
  contract: agentBodyContract(),
})
const skill = (name: string) => ({
  point: skillSkillsPoint.name,
  key: name,
  directory: `skills/${name}`,
  contract: skillBodyContract(),
})
const item = (
  point: string,
  key: string,
  needs: string,
  put: (ctx: Context) => void,
): OfficialItem => ({
  point,
  key,
  module: 'dist/cordis.js',
  export: 'deepResearch',
  needs: [needs],
  put,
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

export const deepResearch = (host: ResearchHost): OfficialPlugin =>
  officialPlugin({
    name: 'deep-research',
    summary:
      'Research in depth: an agent that leads an inquiry, the judgments of the trade as skills, an agent that does one part, an agent that makes a report into a page, and the command /deep-research.',
    root: new URL('../', import.meta.url),
    needs: host.needs,
    members: [
      agent(RESEARCHER),
      agent('research-designer'),
      agent('research-reader'),
      ...SKILLS.map(skill),
      {
        point: promptCommandsPoint.name,
        key: 'deep-research',
        directory: 'prompts/deep-research',
        contract: promptBodyContract(),
      },
      item(INDEPENDENT_SETTINGS_POINT, settingsKeyOf(reportSettings), independentSettingsKey, ctx =>
        ctx.independentSettings.contribute(reportSettings),
      ),
      item(SESSION_CONTEXT_BLOCKS_POINT, WEB_PAGE_BLOCK, sessionContextBlocksKey, ctx =>
        ctx.sessionContextBlocks.register(WEB_PAGE_BLOCK, webPageBlock(ctx, host)),
      ),
      {
        point: loopExtensionsPoint.name,
        key: WRITE_FIRST,
        directory: `loop-extensions/${WRITE_FIRST}`,
        contract: loopExtensionBodyContract(),
      },
      item(LOOP_EXTENSION_BUILTINS_POINT, WRITE_FIRST, loopExtensionBuiltinsKey, ctx =>
        ctx.loopExtensionBuiltins.register(
          WRITE_FIRST,
          writeFirst(given => host.isNamedBy(ctx, given, WRITE_FIRST)),
        ),
      ),
    ],
  })
