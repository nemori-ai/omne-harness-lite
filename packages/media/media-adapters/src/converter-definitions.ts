import {
  capabilityId,
  collectCandidates,
  evaluate,
  type AssetLayerSource,
  type Candidate,
  type JsonValue,
} from '@omne-harness/assets'
import {
  definitionNamesOf,
  type ConverterDefinitions,
  type DefinitionAnswer,
} from '@omne-harness/media-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { CONVERTER_CATEGORY, parseConverterBody } from './converter-category.ts'

/** The layers of one tenant's assets, and how to read the body of a candidate. */
export type ConverterLayers = Readonly<{
  sources: readonly AssetLayerSource[]
  /** The body of the version a candidate selects; undefined when it cannot be read. */
  body(candidate: Candidate): Promise<JsonValue | undefined>
}>

/** Which converter a tenant named for a kind of medium, by kind; a kind it named none for is not there. */
export type ConverterChoices = Readonly<Record<string, string>>

type Resolve = ConverterDefinitions['resolve']
type Tenant = Parameters<Resolve>[0]['tenant']
type Answer = Awaited<ReturnType<Resolve>>

const OFFICIAL = 'official'
const unavailable = (diagnostic: string): Answer => fail({ kind: 'unavailable', diagnostic })

/** Which converter definition a medium goes through, for the type's own kind, then the modality's: the one the tenant named for that kind, and no other when that one cannot serve; with none named, the official one of that kind. */
export function createConverterDefinitions(input: {
  layersOf(tenant: Tenant): Promise<ConverterLayers | undefined>
  /** What the tenant named now; undefined while the setting cannot be read. */
  choicesOf(tenant: Tenant): Promise<ConverterChoices | undefined>
}): ConverterDefinitions {
  async function forKind(
    layers: ConverterLayers,
    kind: string,
    chosen: string | undefined,
  ): Promise<Answer | null> {
    const name = chosen ?? kind
    const capability = capabilityId(CONVERTER_CATEGORY, name)
    if (!capability.ok) return unavailable(`no capability for ${name}`)
    const candidates = await collectCandidates(layers.sources, capability.id)
    const evaluation = evaluate({ layers: candidates, eligible: () => 'yes' })
    if (evaluation.kind === 'unavailable')
      return unavailable(`the ${evaluation.layer} layer of ${name} cannot be read`)
    if (chosen === undefined && !(evaluation.kind === 'winner' && evaluation.layer === OFFICIAL))
      return null
    if (evaluation.kind === 'none')
      return unavailable(`${name}, named for ${kind}, is not there or is disabled`)
    const { candidate } = evaluation
    const body = await layers.body(candidate).catch(() => undefined)
    if (body === undefined) return unavailable(`the body of ${candidate.asset} cannot be read`)
    const parsed = parseConverterBody(body)
    if (!('ok' in parsed))
      return unavailable(`${candidate.asset} no longer holds: ${parsed.failure}`)
    const { engine, parameters, egress } = parsed.ok
    if (parsed.ok.kind !== kind)
      return unavailable(`${candidate.asset} converts ${parsed.ok.kind}, not ${kind}`)
    const definition = { name, revision: candidate.version }
    const answer: DefinitionAnswer = { kind: 'resolved', definition, engine, parameters, egress }
    return succeed(answer)
  }

  return {
    async resolve({ tenant, mediaType }) {
      const [layers, choices] = await Promise.all([
        input.layersOf(tenant).catch(() => undefined),
        input.choicesOf(tenant).catch(() => undefined),
      ])
      if (layers === undefined) return unavailable('the assets of the tenant cannot be had')
      if (choices === undefined)
        return unavailable('which converters the tenant named cannot be read')
      for (const kind of definitionNamesOf(mediaType)) {
        const chosen = Object.hasOwn(choices, kind) ? choices[kind] : undefined
        const answer = await forKind(layers, kind, chosen)
        if (answer !== null) return answer
      }
      return succeed({ kind: 'none' })
    },
  }
}
