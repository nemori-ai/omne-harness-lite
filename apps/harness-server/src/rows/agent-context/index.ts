import type { Context } from '@deepseek-ai/cordis'
import type { VisibleHistoryEntry } from '@omne-harness/agent-contract'
import {
  agentAdoptionsKey,
  agentCompactionInputsKey,
  agentRequestsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { callHandover } from '@omne-harness/context-compaction'
import {
  createAgentContextPlugin,
  MODEL_PREPARATION_RESOURCES,
} from '@omne-harness/agent-context/cordis'
import {
  modelProfilesKey,
  modelRequestPreparationKey,
} from '@omne-harness/model-cordis-contract/cordis'
import {
  contextHolderSourcesKey,
  requestContextKey,
} from '@omne-harness/request-context-cordis-contract/cordis'
import { AGENT_CONTEXT_OWNER } from '../../assembly/agent-context-owner.ts'
import { compactionParametersOf } from '../../model/compaction-parameters.ts'
import { defineRow } from '../../row.ts'
import { catalogToolLookup } from './tools.ts'

export const agentContextPluginInput = Object.freeze({
  toolLookup: catalogToolLookup,
  handover: (messages: readonly VisibleHistoryEntry[], ctx: Context) =>
    callHandover(messages, compactionParametersOf(ctx)),
})

const Assembled = createAgentContextPlugin(agentContextPluginInput)
type MemberConfig = typeof Assembled.Config

export const agentContextRowConfig: MemberConfig = {
  '~standard': {
    ...Assembled.Config['~standard'],
    validate: (value: unknown) => {
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        if ('owner' in value)
          return {
            issues: [
              {
                message:
                  'owner is fixed by the release code (R2-D202); the configuration does not give it',
              },
            ],
          }
        return Assembled.Config['~standard'].validate({ ...value, owner: AGENT_CONTEXT_OWNER })
      }
      return Assembled.Config['~standard'].validate(value)
    },
  },
}

class AgentContextRowPlugin extends Assembled {
  static override readonly Config = agentContextRowConfig
}

export const agentContextRow = defineRow({
  row: 'agent-context',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [agentRequestsKey],
    injects: [
      requestContextKey,
      contextHolderSourcesKey,
      modelRequestPreparationKey,
      MODEL_PREPARATION_RESOURCES,
      modelProfilesKey,
      agentAdoptionsKey,
      agentCompactionInputsKey,
    ],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: AgentContextRowPlugin,
})
