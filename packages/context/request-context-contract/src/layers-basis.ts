import { adoption, record } from './schema-primitives.js'
import { canonical } from './internal.js'
import type { SystemPromptResult } from './prompt.js'
import type { Adoption, EpochId } from './refs.js'
import type { AssemblyInput, ToolDeclarationSet } from './values.js'

/** The system prompt and the tool declarations of one request, with what they were computed from. */
export type FixedLayers = Readonly<{
  definition: string | null
  bindings: readonly Adoption[]
  prompt: Extract<SystemPromptResult, { kind: 'rendered' }>
  declarations: ToolDeclarationSet
}>

/** `digest`: what the layers are kept under, for a request that continues them to name again. */
export type LayersRead =
  | Readonly<{ kind: 'read'; layers: FixedLayers; digest: string }>
  | Readonly<{ kind: 'unreadable'; diagnostic: string }>

export type LayersWhy = 'first' | 'other-recipient' | 'compaction' | 'altered' | 'unreadable'

/** Where the two layers of a request come from: the call it continues, or the facts of now. */
export type LayersBasis =
  | Readonly<{ kind: 'continued'; layers: FixedLayers }>
  | Readonly<{ kind: 'computed'; why: LayersWhy }>

export type LayersQuestion = Readonly<{
  /** The call the request continues; `inherited`: adopted in the session this one was forked from. */
  continued: Readonly<{
    recipient: string
    epoch: EpochId
    inherited: boolean
    layers: LayersRead
  }> | null
  compacted: boolean
  rewritten: boolean
  epoch: EpochId
  recipient: string
  definition: string | null
  bindings: readonly Adoption[]
}>

const computed = (why: LayersWhy): LayersBasis => ({ kind: 'computed', why })

// What was adopted since only adds: every tool the layers hold must still be bound as it was.
function holds(layers: FixedLayers, bindings: readonly Adoption[]): boolean {
  const now = new Map(bindings.map(bound => [bound.name, bound]))
  return layers.bindings.every(kept => {
    const bound = now.get(kept.name)
    return bound?.revision === kept.revision && bound.digest === kept.digest
  })
}

export function layersBasisOf(question: LayersQuestion): LayersBasis {
  const { continued } = question
  if (continued === null) return computed('first')
  if (continued.recipient !== question.recipient) return computed('other-recipient')
  if (question.compacted || (!continued.inherited && continued.epoch !== question.epoch))
    return computed('compaction')
  if (continued.layers.kind === 'unreadable') return computed('unreadable')
  const { layers } = continued.layers
  const altered =
    question.rewritten ||
    layers.definition !== question.definition ||
    !holds(layers, question.bindings)
  return altered ? computed('altered') : { kind: 'continued', layers }
}

export function layersQuestionOf(input: AssemblyInput<unknown>): LayersQuestion {
  const { adopted } = input
  const { route, model } = input.selection.recipient
  return {
    continued:
      adopted === null
        ? null
        : {
            recipient: adopted.coverage.model.recipient,
            epoch: adopted.coverage.history.epoch,
            inherited: adopted.inherited === true,
            layers: adopted.layers ?? { kind: 'unreadable', diagnostic: 'none was kept' },
          },
    compacted: input.transition !== null,
    rewritten: input.alterations.some(alteration => alteration.touches === 'existing-layers'),
    epoch: input.history.epoch,
    recipient: `${route}/${model}`,
    definition: input.assembleContext.definition,
    bindings: input.tools.map(tool => tool.binding),
  }
}

export const fixedLayersText = (layers: FixedLayers): string => canonical(layers)

const texts = (value: unknown, ...keys: readonly string[]): boolean =>
  record(value) && keys.every(key => typeof value[key] === 'string')
const lists = (value: unknown, ...keys: readonly string[]): boolean =>
  record(value) && keys.every(key => Array.isArray(value[key]))

/** The layers a kept text holds; null for a text that holds none. */
export function readFixedLayers(text: string): FixedLayers | null {
  let read: unknown
  try {
    read = JSON.parse(text)
  } catch {
    return null
  }
  if (!record(read) || !lists(read, 'bindings')) return null
  const { definition, prompt, declarations, bindings } = read
  if (definition !== null && typeof definition !== 'string') return null
  if (!(bindings as readonly unknown[]).every(adoption)) return null
  if (!record(prompt) || prompt.kind !== 'rendered') return null
  if (!texts(prompt, 'digest') || !lists(prompt, 'blocks', 'sections')) return null
  if (!texts(declarations, 'digest') || !lists(declarations, 'direct', 'programmatic', 'routes'))
    return null
  return read as unknown as FixedLayers
}
