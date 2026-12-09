import { adoption, record } from './schema-primitives.js'
import { canonical } from './internal.js'
import { assembleSystemPrompt, type SystemPromptResult } from './prompt.js'
import type { Adoption, EpochId } from './refs.js'
import type { AssemblyInput, ToolDeclarationSet } from './values.js'

/** The system prompt and the tool declarations of one request, with the tools they were computed from. */
export type FixedLayers = Readonly<{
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
  /** The sections the system prompt would hold now, in their order; null when it cannot be rendered. */
  sections: readonly Section[] | null
  bindings: readonly Adoption[]
}>
type Section = Readonly<{ name: string; revision: string }>

const computed = (why: LayersWhy): LayersBasis => ({ kind: 'computed', why })

function bound(layers: FixedLayers, bindings: readonly Adoption[]): boolean {
  const now = new Map(bindings.map(each => [each.name, each]))
  return layers.bindings.every(kept => {
    const still = now.get(kept.name)
    return still?.revision === kept.revision && still.digest === kept.digest
  })
}

// The sections the layers hold must stand with their texts and in their order; more may come between them.
function written(layers: FixedLayers, sections: readonly Section[] | null): boolean {
  if (sections === null) return false
  let from = 0
  for (const kept of layers.prompt.sections) {
    const at = sections.findIndex(
      (now, index) => index >= from && now.name === kept.name && now.revision === kept.revision,
    )
    if (at < 0) return false
    from = at + 1
  }
  return true
}

export function layersBasisOf(question: LayersQuestion): LayersBasis {
  const { continued } = question
  if (continued === null) return computed('first')
  if (continued.recipient !== question.recipient) return computed('other-recipient')
  if (question.compacted || (!continued.inherited && continued.epoch !== question.epoch))
    return computed('compaction')
  if (continued.layers.kind === 'unreadable') return computed('unreadable')
  const { layers } = continued.layers
  const stands =
    !question.rewritten && written(layers, question.sections) && bound(layers, question.bindings)
  return stands ? { kind: 'continued', layers } : computed('altered')
}

export function layersQuestionOf(input: AssemblyInput<unknown>): LayersQuestion {
  const { adopted } = input
  const { route, model } = input.selection.recipient
  const prompt =
    input.promptContributions === null
      ? null
      : assembleSystemPrompt(input.promptContributions, input.assembleContext)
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
    sections: prompt === null ? [] : prompt.kind === 'rendered' ? prompt.sections : null,
    bindings: input.tools.map(tool => tool.binding),
  }
}

export const fixedLayersText = (layers: FixedLayers): string => canonical(layers)

const texts = (value: unknown, ...keys: readonly string[]): boolean =>
  record(value) && keys.every(key => typeof value[key] === 'string')
const lists = (value: unknown, ...keys: readonly string[]): boolean =>
  record(value) && keys.every(key => Array.isArray(value[key]))

export function readFixedLayers(text: string): FixedLayers | null {
  let read: unknown
  try {
    read = JSON.parse(text)
  } catch {
    return null
  }
  if (!record(read) || !lists(read, 'bindings')) return null
  const { prompt, declarations, bindings } = read
  if (!(bindings as readonly unknown[]).every(adoption)) return null
  if (!record(prompt) || prompt.kind !== 'rendered') return null
  if (!texts(prompt, 'digest') || !lists(prompt, 'blocks', 'sections')) return null
  if (!texts(declarations, 'digest') || !lists(declarations, 'direct', 'programmatic', 'routes'))
    return null
  return read as unknown as FixedLayers
}
