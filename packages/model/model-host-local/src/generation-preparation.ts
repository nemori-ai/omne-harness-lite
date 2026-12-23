import { NO_RESEND_RETRY_POLICY, type SupplierPort } from '@omne-harness/model'
import {
  GENERATION_REPRESENTATION,
  judgeGeneration,
  nearestGenerationExample,
  type ModelFailure,
  type ModelNeed,
  type ProfileResolution,
} from '@omne-harness/model-contract'
import {
  judgeModelRequest,
  type GenerationRefusal,
  type ModelGenerationPreparation,
  type ModelProfiles,
} from '@omne-harness/model-contract/provider'

export type GenerationPreparationOptions<P> = Readonly<{
  profiles: Pick<ModelProfiles<P>, 'resolve'>
  supplierOf: SupplierPort<P>
  /** The present instant, or null when the clock cannot be read: then nothing is prepared. */
  now: () => string | null
  /** How long the upstream may take, counted from the moment the request leaves, when its profile does not say. */
  deadlineMs: number
  /** How long the request may wait in the host after its preparation; past that it is not sent. */
  sendWithinMs: number
}>

type Failed = { failure: ModelFailure }

const invalid = (field: string, reason: string): Failed => ({
  failure: { kind: 'invalid', field, reason },
})

// A generation is described in words: every generation profile takes text, so the need asks no more.
const TEXT_PROMPT: ModelNeed<'generation'> = Object.freeze({
  kind: 'generation',
  modalities: Object.freeze({ input: Object.freeze(['text'] as const) }),
  source: Object.freeze({
    owner: GENERATION_REPRESENTATION.owner,
    record: GENERATION_REPRESENTATION.name,
    revision: GENERATION_REPRESENTATION.revision,
    digest: GENERATION_REPRESENTATION.digest,
  }),
})

type Resolved = Extract<ProfileResolution<'generation'>, { kind: 'resolved' }>
type Given = Readonly<Record<string, unknown>>

const exampleFor = ({ profile, guide }: Resolved, given: Given): Given | undefined =>
  guide === undefined ? undefined : nearestGenerationExample(profile.definition, guide, given)

const refusalOf = (
  problems: GenerationRefusal['problems'],
  example: Given | undefined,
): GenerationRefusal => ({
  kind: 'invalid',
  field: `parameters/${problems[0].parameter}`,
  reason: problems[0].reason,
  problems,
  ...(example === undefined ? {} : { example }),
})

/** Forms a generation request on the `generation` profile its model resolves to; a model turned off answers excluded. */
export function createGenerationPreparation<P>(
  options: GenerationPreparationOptions<P>,
): ModelGenerationPreparation<P> {
  return {
    async prepare({ principal, tenant, model, parameters, source }) {
      const resolved = await options.profiles.resolve({
        principal,
        tenant,
        route: model,
        required: TEXT_PROMPT,
      })
      if (!('ok' in resolved)) return resolved
      const resolution = resolved.ok
      if (resolution.kind === 'absent')
        return invalid(
          'model',
          resolution.reason === 'unknown-name' ? 'not-a-generation-model' : resolution.reason,
        )
      const [reason] = resolution.reasons
      if (reason !== undefined) return invalid('model', reason)
      const { profile } = resolution
      const judged = judgeGeneration(profile.definition, parameters)
      if ('problems' in judged)
        return { failure: refusalOf(judged.problems, exampleFor(resolution, parameters)) }
      const now = options.now()
      if (now === null || Number.isNaN(Date.parse(now)))
        return {
          failure: { kind: 'unavailable', dependency: 'model-clock', diagnostic: 'unreadable' },
        }
      const supplier = options.supplierOf({
        principal,
        tenant,
        profile,
        supplier: profile.definition.suppliers[0],
      })
      if (!('ok' in supplier)) return supplier
      const request = judgeModelRequest('generation', {
        kind: 'generation',
        profile: profile.adoption,
        suppliers: [supplier.ok],
        fallback: false,
        retryPolicy: NO_RESEND_RETRY_POLICY,
        parameters: judged.ok,
        sendBy: new Date(Date.parse(now) + options.sendWithinMs).toISOString(),
        deadlineMs: profile.definition.deadlineMs ?? String(options.deadlineMs),
        source,
      })
      return 'ok' in request ? request : invalid(request.failure.field, request.failure.reason)
    },
  }
}
