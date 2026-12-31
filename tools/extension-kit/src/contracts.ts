import {
  agentBodyContract,
  loopBodyContract,
  workflowBodyContract,
} from '@omne-harness/agent-contract'
import type { BodyContract, CategoryView, JsonValue } from '@omne-harness/assets'
import { WORKFLOW_DEFINITION_RULES } from '@omne-harness/dispatch-tools'
import { loopExtensionBodyContract } from '@omne-harness/loop-extension-contract'
import { mcpEndpointBodyContract } from '@omne-harness/mcp-contract'
import { converterBodyContract } from '@omne-harness/media-adapters'
import { pluginBodyContract, skinBodyContract } from '@omne-harness/plugin-host-local'
import { promptBodyContract } from '@omne-harness/prompt-command-source'
import { skillBodyContract } from '@omne-harness/skill-contract'
import { toolBodyContract } from '@omne-harness/tool-contract'
import { scriptConstructionOf, scriptToolLayout } from '@omne-harness/tool-contract/provider'

/** A tool a tenant writes is a script: the general rules of a tool, over what the script says of itself. */
function scriptToolContract(): BodyContract {
  const general = toolBodyContract()
  return {
    ...general,
    layout: scriptToolLayout,
    judge(body, context) {
      const construction = scriptConstructionOf(body as JsonValue)
      if (construction === undefined) return { ok: false, rejected: 'unknown-tool-publication' }
      return 'ok' in construction
        ? general.judge(body, context)
        : { ok: false, rejected: construction.failure.reason }
    },
  }
}

/** The rules of the categories that need nothing running, as their owners give them, by category. */
export function carriedContracts(
  categories: CategoryView,
  official: (host: string) => boolean,
): ReadonlyMap<string, BodyContract> {
  const all: readonly BodyContract[] = [
    agentBodyContract(),
    loopBodyContract(),
    workflowBodyContract(WORKFLOW_DEFINITION_RULES),
    loopExtensionBodyContract(),
    mcpEndpointBodyContract(),
    converterBodyContract(),
    pluginBodyContract(categories, official),
    skinBodyContract(categories),
    promptBodyContract(),
    skillBodyContract(),
    scriptToolContract(),
  ]
  return new Map(all.map(contract => [contract.category, contract]))
}
