import {
  KIND_TRAITS,
  supportedReasoningEfforts,
  type GenerationGuide,
  type ModelProfileDefinition,
  type ProfileKind,
} from '@omne-harness/model-contract'
import { supplyOf, type ModelSupply } from '@omne-harness/model-contract/provider'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { CallFailure } from '@omne-harness/tool-contract/provider'
import { listed, resolved, resolvedOf, type Resolved } from './listing.ts'
import { modelRefused } from './naming.ts'
import type { ModelsCallSource } from './port.ts'
import { SEARCHABLE_KINDS, type ArgumentsOf } from './protocol.ts'
import { generationCard } from './card.ts'
import { valuesPage } from './values.ts'

/** The text a reader gets and the value a program gets; the text is a head line and the JSON of the value. */
export type Answer = Outcome<Readonly<{ head: string; data: unknown }>, CallFailure>

const KEY = {
  available: 'available',
  missing: 'missing',
  unreadable: 'unknown',
  unavailable: 'unknown',
} as const
const PRICE = 'not known before a call; its cost is recorded after it'
const NOT_STARTED = 'a live call is started by a live loop, not by Models'

/** A model that places or orders what it is given gives no content of its own. */
const outputOf = (definition: ModelProfileDefinition): readonly string[] =>
  'output' in definition ? definition.output : []

/** One model as a list shows it: the same facts a person's model list gives, and its provider. */
function lineOf(resolution: Resolved) {
  const { identity, definition } = resolution.profile
  const keyless = resolution.credential === 'missing'
  const reasons = [
    ...resolution.reasons.filter(reason => reason !== 'not-enabled'),
    ...(keyless ? ['no-key'] : []),
  ]
  return {
    model: identity.route,
    provider: definition.suppliers[0].provider,
    kind: definition.kind,
    input: [...definition.input],
    output: [...outputOf(definition)],
    usable: resolution.selectable && !keyless,
    ...(reasons.length === 0 ? {} : { why: reasons }),
    enabled: !resolution.reasons.includes('not-enabled'),
    key: KEY[resolution.credential],
    ...(definition.kind === 'llm'
      ? { reasoningEfforts: supportedReasoningEfforts(definition) }
      : {}),
    ...(resolution.guide === undefined
      ? {}
      : { tasks: resolution.guide.tasks.map(({ task }) => task) }),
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

export async function searchModels(
  source: ModelsCallSource,
  params: ArgumentsOf<'search'>['params'],
): Promise<Answer> {
  const kinds = params.kind === undefined ? SEARCHABLE_KINDS : [params.kind]
  const models: ReturnType<typeof lineOf>[] = []
  const supply: Record<string, ReturnType<typeof supplyLine>> = {}
  for (const kind of kinds) {
    const read = await listed(source, kind)
    if ('failure' in read) return read
    supply[kind] = supplyLine(supplyOf(read))
    for (const resolution of resolvedOf(read.ok)) {
      const { definition } = resolution.profile
      if (holds(definition.input, params.input) && holds(outputOf(definition), params.output))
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
    if ('failure' in read) return read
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
function factsOf(definition: ModelProfileDefinition, guide: GenerationGuide | undefined) {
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
      return generationCard(definition, guide)
    case 'embedding':
      return {
        dimensions: definition.dimensions,
        purposes: definition.purposes,
        ...(definition.needsPurpose === true ? { purpose: 'must be given' } : {}),
        forms: definition.forms,
        space: definition.space,
        maxItems: definition.maxItems,
        ...readingFacts(definition),
        severalPartsInOneItem: definition.fuses === true,
        piecesOfDocuments: definition.documents ?? 'none',
        ...(definition.filesAlone === true ? { files: 'one, in a call by itself' } : {}),
        ...(definition.textApart === true ? { media: 'in a call without texts' } : {}),
      }
    case 'rerank':
      return {
        query: definition.query,
        maxDocuments: definition.maxDocuments,
        maxDocumentTokens: definition.maxDocumentTokens,
        ...readingFacts(definition),
        instructions: definition.instructions === true,
        scores: definition.scores === 'any' ? 'any number; compare within one call' : '0 to 1',
      }
    default:
      return {}
  }
}

const TOO_LONG = {
  refused: 'the call is refused',
  cut: 'it is cut with nothing said, and charged',
} as const

const readingFacts = (definition: ModelProfileDefinition<'embedding' | 'rerank'>) => ({
  ...(definition.kind === 'embedding' ? { maxItemTokens: definition.maxItemTokens } : {}),
  tooLong: TOO_LONG[definition.overlong],
  ...(definition.fileTypes === undefined ? {} : { fileTypes: [...definition.fileTypes] }),
})

export async function inspectModel(
  source: ModelsCallSource,
  params: ArgumentsOf<'inspect'>['params'],
): Promise<Answer> {
  const paged = [params.values, params.after, params.limit].some(each => each !== undefined)
  const kinds = params.kind === undefined ? SEARCHABLE_KINDS : [params.kind]
  const found = []
  for (const kind of kinds) {
    const resolution = await resolved(source, kind, params.model)
    if ('failure' in resolution) return resolution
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
      ...(resolution.ok.guide === undefined ? { price: PRICE } : {}),
      ...factsOf(definition, resolution.ok.guide),
    })
  }
  if (found.length === 0) return fail(await modelRefused(source, params.model, params.kind))
  return succeed({ head: `done Models inspect ${params.model}`, data: { models: found } })
}
