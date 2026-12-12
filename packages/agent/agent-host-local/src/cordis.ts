import { independentSettingsPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { cacheWarmthSettings } from './warmth-settings.ts'

export { agentHostPlugin, createAgentHostLocalPlugin } from './host-plugin.ts'

/** The agent brings its own warmth settings; the row that runs the agent host loads it. */
export const agentCacheWarmthSettingsPlugin = independentSettingsPlugin(
  'agent-cache-warmth-settings',
  cacheWarmthSettings,
)
export { agentDefinitionCategory, agentDefinitionCategoryPlugin } from './category.ts'
export { loopDefinitionCategoryPlugin } from './loop-category.ts'
export type {
  AgentHostLocalPluginInput,
  AgentHostPlugin,
  AgentHostStopInput,
  AgentHostStopResult,
  AgentHostUnsettled,
} from './host-plugin.ts'
export type { AgentHostConfig } from './host-config.ts'
