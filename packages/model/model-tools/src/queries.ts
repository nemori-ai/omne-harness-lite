import {
  chatNeedOf,
  generationRuleText,
  KIND_TRAITS,
  supportedReasoningEfforts,
  type ModelFailure,
  type ModelNeed,
  type ModelProfileDefinition,
  type ProfileKind,
  type ProfileResolution,
} from '@omne-harness/model-contract'
import {
  supplyOf,
  type ModelChoices,
  type ModelSupply,
} from '@omne-harness/model-contract/provider'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ModelsCallSource } from './port.ts'
import { SEARCHABLE_KINDS, type ArgumentsOf } from './protocol.ts'
import { parameterLine, valuesPage } from './values.ts'

/** The text a reader gets and the value a program gets; the text is a head line and the JSON of the value. */
export type Answer = Outcome<
  Readonly<{ head: string; data: unknown }>,
  Readonly<{ reason: string }>
>
type Kind = (typeof SEARCHABLE_KINDS)[number]
type Resolved = Extract<ProfileResolution, { kind: 'resolved' }>

const KEY = {
  available: 'available',
  missing: 'missing',
  unreadable: 'unknown',
  unavailable: 'unknown',
} as const
const PRICE = 'not known before a call; its cost is recorded after it'
const NOT_STARTED = 'a live call is started by a live loop, not by Models'
const UNAVAILABLE = 'the model list cannot be read now. Try again later.'
const DENIED = 'you may not read the model list of this tenant.'

function needOf(source: ModelsCallSource, kind: Kind): ModelNeed {
  return kind === 'llm'
    ? chatNeedOf(source.requirement)
    : { kind, source: source.requirement.source }
}

async function listed(
  source: ModelsCallSource,
  kind: Kind,
): Promise<Outcome<ModelChoices, ModelFailure> | undefined> {
  const profiles = source.profiles()
  if (profiles === undefined) return undefined
  try {
    return await profiles.list({
      principal: source.principal,
      tenant: source.tenant,
      selected: null,
      required: needOf(source, kind),
    })
  } catch {
    return undefined
  }
}

const refusal = (failure: ModelFailure | undefined) =>
  fail({ reason: failure?.kind === 'denied' ? DENIED : UNAVAILABLE })

/** One model as a list shows it: the same facts a person's model list gives, and its provider. */
function lineOf(resolution: Resolved) {
  const { identity, definition } = resolution.profile
  const reasons = resolution.reasons.filter(reason => reason !== 'not-enabled')
  return {
    model: identity.route,
    provider: definition.suppliers[0].provider,
    kind: definition.kind,
    input: [...definition.input],
    output: [...definition.output],
    usable: resolution.selectable,
    ...(reasons.length === 0 ? {} : { why: reasons }),
    enabled: !resolution.reasons.includes('not-enabled'),
    key: KEY[resolution.credential],
    ...(definition.kind === 'llm'
      ? { reasoningEfforts: supportedReasoningEfforts(definition) }
      : {}),
    ...(resolution.defaultReasoningEffort === undefined
      ? {}
      : { defaultReasoningEffort: resolution.defaultReasoningEffort }),
  }
}

function supplyLine(supply: ModelSupply) {
  if (supply.state !== 'blocked') return { state: supply.state }
  switch (supply.by) {
    case 'no-offering':
      return { state: 'blocked', by: supply.by }
    case 'credential':
      return { state: 'blocked', by: supply.by, providers: [...supply.providers] }
    default:
      return {
        state: 'blocked',
        by: supply.by,
        models: supply.models.map(({ provider, route }) => ({ provider, route })),
      }
  }
}

const holds = (held: readonly string[], asked: readonly string[] | undefined) =>
  asked === undefined || asked.every(item => held.includes(item))

const resolvedOf = (choices: ModelChoices) =>
  choices.choices.filter((choice): choice is Resolved => choice.kind === 'resolved')

export async function searchModels(
  source: ModelsCallSource,
  params: ArgumentsOf<'search'>['params'],
): Promise<Answer> {
  const kinds = params.kind === undefined ? SEARCHABLE_KINDS : [params.kind]
  const models: ReturnType<typeof lineOf>[] = []
  const supply: Record<string, ReturnType<typeof supplyLine>> = {}
  for (const kind of kinds) {
    const read = await listed(source, kind)
    if (read === undefined || 'failure' in read) return refusal(read?.failure)
    supply[kind] = supplyLine(supplyOf(read))
    for (const resolution of resolvedOf(read.ok)) {
      const { definition } = resolution.profile
      if (holds(definition.input, params.input) && holds(definition.output, params.output))
        models.push(lineOf(resolution))
    }
  }
  return succeed({ head: 'done Models search', data: { models, supply } })
}

export async function listProviders(source: ModelsCallSource): Promise<Answer> {
  const providers = new Map<
    string,
    { provider: string; key: string; kinds: Record<string, { on: number; all: number }> }
  >()
  for (const kind of SEARCHABLE_KINDS) {
    const read = await listed(source, kind)
    if (read === undefined || 'failure' in read) return refusal(read?.failure)
    for (const resolution of resolvedOf(read.ok)) {
      const line = lineOf(resolution)
      const entry = providers.get(line.provider) ?? {
        provider: line.provider,
        key: line.key,
        kinds: {},
      }
      const count = entry.kinds[kind] ?? { on: 0, all: 0 }
      entry.kinds[kind] = { on: count.on + (line.enabled ? 1 : 0), all: count.all + 1 }
      providers.set(line.provider, entry)
    }
  }
  return succeed({ head: 'done Models providers', data: { providers: [...providers.values()] } })
}

/** The facts a choice needs, by kind; never the layer, revision or lock a profile comes from. */
function factsOf(definition: ModelProfileDefinition) {
  switch (definition.kind) {
    case 'llm':
      return {
        window: definition.context.window.provided,
        maxOutput: definition.context.output.provided,
        ...(definition.context.input === null
          ? {}
          : { maxInput: definition.context.input.provided }),
        ...(definition.fileTypes === undefined ? {} : { files: [...definition.fileTypes] }),
        limits: definition.limits.map(({ metric, provided }) => ({ metric, max: provided })),
        parameters: definition.parameters.map(parameter => parameter.kind),
      }
    case 'decisions':
      return { maxQuestions: definition.maxQuestions }
    case 'live':
      return {
        voices: [...definition.voices],
        audioFormats: [...definition.audioFormats],
        maxSessionSeconds: definition.maxSessionSeconds,
        note: NOT_STARTED,
      }
    case 'generation':
      return {
        products: definition.output[0],
        maxProducts: definition.maxProducts,
        ...(definition.usageUnit === undefined ? {} : { usageUnit: definition.usageUnit }),
        parameters: definition.parameters.map(parameterLine),
        ...(definition.rules === undefined
          ? {}
          : { rules: definition.rules.map(generationRuleText) }),
      }
    default:
      return {}
  }
}

export async function inspectModel(
  source: ModelsCallSource,
  params: ArgumentsOf<'inspect'>['params'],
): Promise<Answer> {
  const profiles = source.profiles()
  if (profiles === undefined) return fail({ reason: UNAVAILABLE })
  const paged = [params.values, params.after, params.limit].some(each => each !== undefined)
  const kinds = params.kind === undefined ? SEARCHABLE_KINDS : [params.kind]
  const found = []
  for (const kind of kinds) {
    let resolution: Outcome<ProfileResolution, ModelFailure>
    try {
      resolution = await profiles.resolve({
        principal: source.principal,
        tenant: source.tenant,
        route: params.model,
        required: needOf(source, kind),
      })
    } catch {
      return fail({ reason: UNAVAILABLE })
    }
    if ('failure' in resolution) return refusal(resolution.failure)
    if (resolution.ok.kind !== 'resolved') continue
    const { definition } = resolution.ok.profile
    if (paged) {
      const page = valuesPage(params.model, definition, params)
      return 'failure' in page
        ? page
        : succeed({ head: `done Models inspect ${params.model}`, data: page.ok })
    }
    found.push({
      ...lineOf(resolution.ok),
      usage: KIND_TRAITS[definition.kind as ProfileKind].usage,
      price: PRICE,
      ...factsOf(definition),
    })
  }
  if (found.length === 0)
    return fail({
      reason: `no model is named ${params.model}${params.kind === undefined ? '' : ` among the ${params.kind} models`}. Use search to list the models.`,
    })
  return succeed({ head: `done Models inspect ${params.model}`, data: { models: found } })
}
