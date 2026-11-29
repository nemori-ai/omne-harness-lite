import { categoryContributionPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { agentLoopsPoint } from '@omne-harness/agent-cordis-contract/cordis'
import { loopBodyContract, loopDefinitionCategoryDisplay } from '@omne-harness/agent-contract'

export const loopDefinitionCategoryPlugin = categoryContributionPlugin(
  'loop-definition-category',
  { contract: loopBodyContract(), display: loopDefinitionCategoryDisplay },
  agentLoopsPoint,
)
