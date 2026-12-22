import { NO_RESEND_RETRY_POLICY, type SupplierPort } from '@omne-harness/model'
import {
  GENERATION_PARAMETERS,
  GENERATION_REPRESENTATION,
  judgeGenerationMedia,
  type GenerationParameter,
  type GenerationParameterDeclaration,
  type GenerationParameterName,
  type GenerationValueRule,
  type ModelFailure,
  type ModelNeed,
  type ModelProfile,
} from '@omne-harness/model-contract'
import {
  judgeModelRequest,
  type ModelGenerationPreparation,
  type ModelProfiles,
} from '@omne-harness/model-contract/provider'

type Given = Parameters<ModelGenerationPreparation<unknown>['prepare']>[0]['parameters']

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

const isName = (value: string): value is GenerationParameterName =>
  GENERATION_PARAMETERS.some(name => name === value)

type RuleOf<K extends GenerationValueRule['kind']> = Extract<GenerationValueRule, { kind: K }>

function textValue(rule: RuleOf<'text'>, given: unknown): string | null {
  if (typeof given !== 'string' || given.length === 0) return null
  return BigInt(given.length) <= BigInt(rule.maxLength) ? given : null
}

function integerValue(rule: RuleOf<'integer'>, given: unknown): string | null {
  const text = typeof given === 'number' && Number.isSafeInteger(given) ? String(given) : given
  if (typeof text !== 'string' || !/^(0|-?[1-9][0-9]*)$/u.test(text)) return null
  const value = BigInt(text)
  return value >= BigInt(rule.min) && value <= BigInt(rule.max) ? text : null
}

function valueOf(
  rule: Exclude<GenerationValueRule, { kind: 'media' }>,
  given: unknown,
): string | boolean | null {
  switch (rule.kind) {
    case 'text':
      return textValue(rule, given)
    case 'integer':
      return integerValue(rule, given)
    case 'choice':
      return typeof given === 'string' && rule.values.includes(given) ? given : null
    case 'switch':
      return typeof given === 'boolean' ? given : null
  }
}

function parameterOf(
  profile: ModelProfile<'generation'>,
  declaration: GenerationParameterDeclaration,
  given: unknown,
): { ok: GenerationParameter['value'] } | { reason: string } {
  if (declaration.value.kind === 'media') {
    const media = judgeGenerationMedia(declaration.value, given)
    return 'ok' in media ? media : { reason: media.failure }
  }
  const value = valueOf(declaration.value, given ?? null)
  if (value === null) return { reason: 'value' }
  const over =
    declaration.name === 'count' && BigInt(String(value)) > BigInt(profile.definition.maxProducts)
  return over ? { reason: 'over-max-products' } : { ok: value }
}

/** The parameters a call gives, held to the profile: each named once, of the vocabulary, declared, in its range. */
export function judgeGenerationParameters(
  profile: ModelProfile<'generation'>,
  given: Given,
): { ok: readonly GenerationParameter[] } | Failed {
  const declared = new Map<string, GenerationParameterDeclaration>(
    profile.definition.parameters.map(each => [each.name, each]),
  )
  const parameters: GenerationParameter[] = []
  for (const name of Object.keys(given).sort()) {
    const field = `parameters/${name}`
    if (!isName(name)) return invalid(field, 'unknown-parameter')
    const declaration = declared.get(name)
    if (declaration === undefined)
      return { failure: { kind: 'unsupported', field, adapter: profile.adoption } }
    const judged = parameterOf(profile, declaration, given[name])
    if (!('ok' in judged)) return invalid(field, judged.reason)
    parameters.push({ name, value: judged.ok })
  }
  for (const declaration of profile.definition.parameters)
    if (declaration.required && !Object.hasOwn(given, declaration.name))
      return invalid(`parameters/${declaration.name}`, 'missing')
  return { ok: parameters }
}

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
      const judged = judgeGenerationParameters(profile, parameters)
      if ('failure' in judged) return judged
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
