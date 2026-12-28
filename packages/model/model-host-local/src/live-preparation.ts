import { NO_RESEND_RETRY_POLICY, type SupplierPort } from '@omne-harness/model'
import {
  LIVE_REPRESENTATION,
  type LiveCounting,
  type LiveLimits,
  type LiveModelRequest,
  type ModelFailure,
  type ModelNeed,
  type ModelProfile,
} from '@omne-harness/model-contract'
import {
  countTexts,
  judgeModelRequest,
  type ModelLivePreparation,
  type ModelProfiles,
  type TokenizerSource,
} from '@omne-harness/model-contract/provider'

export type LivePreparationOptions<P> = Readonly<{
  profiles: Pick<ModelProfiles<P>, 'resolve'>
  supplierOf: SupplierPort<P>
  tokenizers: TokenizerSource
}>

const invalid = (field: string, reason: string): { failure: ModelFailure } => ({
  failure: { kind: 'invalid', field, reason },
})

// A live call is a spoken one: it takes voice in and gives voice out.
const SPOKEN: ModelNeed<'live'> = Object.freeze({
  kind: 'live',
  modalities: Object.freeze({
    input: Object.freeze(['voice'] as const),
    output: Object.freeze(['voice'] as const),
  }),
  source: Object.freeze({
    owner: LIVE_REPRESENTATION.owner,
    record: LIVE_REPRESENTATION.name,
    revision: LIVE_REPRESENTATION.revision,
    digest: LIVE_REPRESENTATION.digest,
  }),
})

type Message = LiveModelRequest['history'][number]

const textOf = (message: Message) =>
  message.blocks.map(block => (block.kind === 'text' ? block.text : '')).join('')

/** An unpaired surrogate makes the whole request no JSON to the upstream, so none is sent. */
const wellFormed = (message: Message): Message =>
  ({
    ...message,
    blocks: message.blocks.map(block =>
      block.kind === 'text' ? { ...block, text: block.text.toWellFormed() } : block,
    ),
  }) as unknown as Message

async function counted(
  tokenizers: TokenizerSource,
  counting: LiveCounting,
  texts: readonly string[],
): Promise<Readonly<{ ok: readonly number[] }> | Readonly<{ failure: ModelFailure }>> {
  const counts = await countTexts(tokenizers, counting.tokenizer, texts)
  if ('ok' in counts) return counts
  const diagnostic =
    counts.failure.kind === 'unavailable' ? counts.failure.diagnostic : counts.failure.kind
  return { failure: { kind: 'unavailable', dependency: 'tokenizer', diagnostic } }
}

/** The first limit of the profile the request goes past by the upstream's own count, or null; nothing is cut to fit. */
function pastLimits(
  limits: LiveLimits,
  counting: LiveCounting,
  [told = 0, ...said]: readonly number[],
): ModelFailure | null {
  const history = said.reduce((sum, tokens) => sum + tokens + Number(counting.perMessage), 0)
  const checks = [
    ['history', said.length, limits.historyMessages, 'messages'],
    ['history', history, limits.historyTokens, 'tokens'],
    ['instructions', told, limits.instructionsTokens, 'tokens'],
  ] as const
  for (const [field, given, most, unit] of checks)
    if (given > Number(most))
      return { kind: 'invalid', field, reason: `${given} ${unit}, at most ${most}` }
  return null
}

type Asked<P> = Parameters<ModelLivePreparation<P>['prepare']>[0]
type Named<P> = Pick<Asked<P>, 'principal' | 'tenant' | 'model'>
type LiveProfile = ModelProfile<'live'>

async function liveProfile<P>(
  profiles: LivePreparationOptions<P>['profiles'],
  { principal, tenant, model }: Named<P>,
): Promise<Readonly<{ ok: LiveProfile }> | Readonly<{ failure: ModelFailure }>> {
  const resolved = await profiles.resolve({ principal, tenant, route: model, required: SPOKEN })
  if (!('ok' in resolved)) return resolved
  const resolution = resolved.ok
  if (resolution.kind === 'absent')
    return invalid(
      'model',
      resolution.reason === 'unknown-name' ? 'not-a-live-model' : resolution.reason,
    )
  const [reason] = resolution.reasons
  return reason === undefined ? { ok: resolution.profile } : invalid('model', reason)
}

/** The first thing asked that the profile does not offer, or null. */
function unoffered<P>(
  { voices, media, asks: answers }: LiveProfile['definition'],
  { voice, handshake, asks = [] }: Asked<P>,
): { failure: ModelFailure } | null {
  if (voice !== undefined && !voices.includes(voice)) return invalid('voice', 'not-offered')
  const via = handshake === undefined ? 'link' : 'direct'
  if (!media.includes(via)) return invalid('media', `no-evidence-for-${via}`)
  return asks.length > 0 && answers !== true ? invalid('asks', 'not-answered') : null
}

/** Forms a live request on the `live` profile its model resolves to: it takes in what the profile takes in. */
export function createLivePreparation<P>(
  options: LivePreparationOptions<P>,
): ModelLivePreparation<P> {
  return {
    async prepare(asked) {
      const { principal, tenant, history = [], voice, handshake } = asked
      const { asks = [], shorterHistories = [] } = asked
      const found = await liveProfile(options.profiles, asked)
      if ('failure' in found) return found
      const profile = found.ok
      const { definition } = profile
      const refused = unoffered(definition, asked)
      if (refused !== null) return refused
      const supplier = options.supplierOf({
        principal,
        tenant,
        profile,
        supplier: definition.suppliers[0],
      })
      if (!('ok' in supplier)) return supplier
      const judged = judgeModelRequest('live', {
        kind: 'live',
        profile: profile.adoption,
        suppliers: [supplier.ok],
        fallback: false,
        retryPolicy: NO_RESEND_RETRY_POLICY,
        source: asked.source,
        input: definition.input,
        instructions: asked.instructions,
        history,
        voice: voice ?? null,
        media:
          handshake === undefined
            ? { via: 'link', audio: definition.audioFormats[0] }
            : { via: 'direct', handshake },
        ...(asks.length === 0 ? {} : { asks }),
        ...(shorterHistories.length === 0 ? {} : { shorterHistories }),
      })
      if (!('ok' in judged)) return invalid(judged.failure.field, judged.failure.reason)
      const request = {
        ...judged.ok,
        instructions: judged.ok.instructions.toWellFormed(),
        history: judged.ok.history.map(wellFormed),
      }
      const texts = [request.instructions, ...request.history.map(textOf)]
      const counts = await counted(options.tokenizers, definition.counting, texts)
      if ('failure' in counts) return counts
      const past = pastLimits(definition.limits, definition.counting, counts.ok)
      return past === null ? { ok: request } : { failure: past }
    },
    async measure(asked) {
      const found = await liveProfile(options.profiles, asked)
      if ('failure' in found) return found
      const { counting } = found.ok.definition
      const counts = await counted(options.tokenizers, counting, asked.texts)
      return 'failure' in counts
        ? counts
        : { ok: { tokens: counts.ok, perMessage: Number(counting.perMessage) } }
    },
  }
}
