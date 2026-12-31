import type { Context } from '@deepseek-ai/cordis'
import type { LoopData, LoopLiveLine, LoopOpenings } from '@omne-harness/agent-contract'
import { releaseLoopDestinationsOf } from './loop-destinations.ts'
import {
  releaseLoopContextReadsOf,
  releaseLoopMediaOf,
  releaseResultRepresentationsOf,
} from './loop-reads.ts'
import { releaseToolRequestsOf } from './tool-requests.ts'
import { createLoopNamedCalls } from '@omne-harness/agent-host-local'
import type { AgentHostLocalPluginInput } from '@omne-harness/agent-host-local/cordis'
import { liveFrontKey } from '@omne-harness/live-adapters/cordis'
import type { ModelLiveCalls } from '@omne-harness/model-contract'
import {
  modelDecisionPreparationKey,
  modelEmbeddingPreparationKey,
  modelGenerationPreparationKey,
  modelLiveCallsKey,
  modelLivePreparationKey,
  modelProfilesKey,
  modelRerankPreparationKey,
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
      embeddings: () => ctx.get(modelEmbeddingPreparationKey, false),
      reranks: () => ctx.get(modelRerankPreparationKey, false),
    },
    gate: (command, params) => ({
      name: GATE,
      arguments: {
        ...judgedAs(command, params),
        intent: `a loop asks ${command} of ${String(params['model'])}`,
      },
    }),
  })
}

// Models has no command that could hold a live call: opening one is judged as the chat of the same model.
const judgedAs = (command: string, params: Readonly<Record<string, LoopData>>) =>
  command === 'live'
    ? {
        command: 'chat',
        params: { model: params['model'] ?? null, prompt: params['instructions'] ?? null },
      }
    : { command, params }

const NO_LIVE = {
  kind: 'unavailable',
  dependency: 'live-calls',
  diagnostic: 'no live calls now',
} as const

/** What the live nodes of a loop say to and end Model's live calls with: the live calls of this tree, taken at each call. */
export function releaseLoopLiveCallsOf(ctx: Context): ModelLiveCalls<unknown> {
  const now = () => ctx.get(modelLiveCallsKey, false)
  return {
    command: async input => (await now()?.command(input)) ?? { failure: NO_LIVE },
    end: async input => (await now()?.end(input)) ?? { failure: NO_LIVE },
    media: async input => (await now()?.media(input)) ?? { failure: NO_LIVE },
  }
}

const NO_FRONT = { kind: 'unavailable', owner: 'live', diagnostic: 'Live is not here now' } as const

/** The other side of a live call, as the front of one gives it things and opens on its conversation: Live's, taken at each call. */
export const releaseLiveLineOf = (ctx: Context): LoopLiveLine<unknown> => ({
  give: async input =>
    (await ctx.get(liveFrontKey, false)?.line.give(input)) ?? { failure: NO_FRONT },
})
export const releaseOpeningsOf = (ctx: Context): LoopOpenings<unknown> => ({
  prepare: async input =>
    (await ctx.get(liveFrontKey, false)?.openings.prepare(input)) ?? { failure: NO_FRONT },
})

/** What the Agent host row of the release is given for the calls a loop makes for itself. */
export const releaseLoopCallSources = {
  toolRequestsOf: releaseToolRequestsOf,
  namedCallsOf: releaseNamedCallsOf,
  destinationsOf: releaseLoopDestinationsOf,
  contextReadsOf: releaseLoopContextReadsOf,
  mediaOf: releaseLoopMediaOf,
  representationsOf: releaseResultRepresentationsOf,
  liveCallsOf: releaseLoopLiveCallsOf,
  liveLineOf: releaseLiveLineOf,
  openingsOf: releaseOpeningsOf,
} as const
