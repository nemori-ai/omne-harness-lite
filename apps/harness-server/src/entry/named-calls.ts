import type { Context } from '@deepseek-ai/cordis'
import { releaseLoopDestinationsOf } from './loop-destinations.ts'
import { releaseLoopContextReadsOf, releaseLoopMediaOf } from './loop-reads.ts'
import { releaseToolRequestsOf } from './tool-requests.ts'
import { createLoopNamedCalls } from '@omne-harness/agent-host-local'
import type { AgentHostLocalPluginInput } from '@omne-harness/agent-host-local/cordis'
import {
  modelDecisionPreparationKey,
  modelGenerationPreparationKey,
  modelLivePreparationKey,
  modelProfilesKey,
  modelRequestPreparationKey,
} from '@omne-harness/model-cordis-contract/cordis'

export type ReleaseNamedCalls = NonNullable<AgentHostLocalPluginInput['namedCalls']>

/** The tool whose gate governs calling a model by its name: a loop node is judged as the same command of it. */
const GATE = 'Models'

/** The other end of the loop nodes that call a model by its name, on the Model ports of this tree, each taken at the call. */
export function releaseNamedCallsOf(ctx: Context): ReleaseNamedCalls {
  return createLoopNamedCalls({
    ports: {
      profiles: () => ctx.get(modelProfilesKey, false),
      requests: () => ctx.get(modelRequestPreparationKey, false),
      decisions: () => ctx.get(modelDecisionPreparationKey, false),
      generations: () => ctx.get(modelGenerationPreparationKey, false),
      lives: () => ctx.get(modelLivePreparationKey, false),
    },
    gate: (command, params) => ({
      name: GATE,
      arguments: {
        command,
        intent: `a loop asks ${command} of ${String(params['model'])}`,
        params,
      },
    }),
  })
}

/** What the Agent host row of the release is given for the calls a loop makes for itself. */
export const releaseLoopCallSources = {
  toolRequestsOf: releaseToolRequestsOf,
  namedCallsOf: releaseNamedCallsOf,
  destinationsOf: releaseLoopDestinationsOf,
  contextReadsOf: releaseLoopContextReadsOf,
  mediaOf: releaseLoopMediaOf,
} as const
