import {
  REASONING_EFFORTS,
  isReasoningEffort,
  type ReasoningEffort,
} from '@omne-harness/model-contract'
import type { AgentDefinition, AssetReference, CapabilityRef } from './definition.ts'

export const INHERITED_CATEGORIES = ['tool', 'skill', 'mcp'] as const
export type InheritedCategory = (typeof INHERITED_CATEGORIES)[number]

/** `tenant`: what the tenant holds in force, its organization's with it. */
export const INHERITED_LAYERS = ['official', 'tenant'] as const
export type InheritedLayer = (typeof INHERITED_LAYERS)[number]

/** A definition that inherits takes in all that layer holds of these categories, read anew at every adoption. */
export type Inheritance = Readonly<{
  from: InheritedLayer
  categories: readonly InheritedCategory[]
  resident?: boolean
}>

/** The model a session of a definition starts with when whoever makes it names none. */
export type DefaultModel = Readonly<{ name: string; reasoningEffort?: ReasoningEffort }>

type Fields = Readonly<Record<string, unknown>>
const fieldsOf = (value: unknown): Fields | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : undefined
const unknownField = (fields: Fields, known: readonly string[]) =>
  Object.keys(fields).find(key => !known.includes(key))

/** What is wrong with what a definition writes under `inherit`, read as plain values. */
export function inheritProblem(value: unknown): string | undefined {
  if (value === undefined) return undefined
  const fields = fieldsOf(value)
  if (fields === undefined) return 'inherit is not {from, categories, resident?}'
  const extra = unknownField(fields, ['from', 'categories', 'resident'])
  if (extra !== undefined) return `inherit has ${extra}, which is no field of it`
  const { from, categories, resident } = fields
  if (!INHERITED_LAYERS.some(one => one === from))
    return `inherit.from is ${JSON.stringify(from)}; it is one of ${INHERITED_LAYERS.join(', ')}`
  if (!Array.isArray(categories) || categories.length === 0)
    return 'inherit.categories names nothing'
  const wrong: unknown = categories.find(each => !INHERITED_CATEGORIES.some(one => one === each))
  if (wrong !== undefined)
    return `inherit.categories has ${JSON.stringify(wrong)}; it is one of ${INHERITED_CATEGORIES.join(', ')}`
  const twice: unknown = categories.find((each, index) => categories.indexOf(each) !== index)
  if (twice !== undefined) return `inherit.categories names ${String(twice)} twice`
  return resident === undefined || typeof resident === 'boolean'
    ? undefined
    : 'inherit.resident is not true or false'
}

/** What is wrong with what a definition writes under `defaultModel`, read as plain values. Whether a model of that name is there is not asked here. */
export function defaultModelProblem(value: unknown): string | undefined {
  if (value === undefined) return undefined
  const fields = fieldsOf(value)
  if (fields === undefined) return 'defaultModel is not {name, reasoningEffort?}'
  const extra = unknownField(fields, ['name', 'reasoningEffort'])
  if (extra !== undefined) return `defaultModel has ${extra}, which is no field of it`
  const { name, reasoningEffort } = fields
  if (typeof name !== 'string' || name === '') return 'defaultModel.name is missing or is not text'
  return reasoningEffort === undefined || isReasoningEffort(reasoningEffort)
    ? undefined
    : `defaultModel.reasoningEffort is ${JSON.stringify(reasoningEffort)}; it is one of ${REASONING_EFFORTS.join(', ')}`
}

const same = (left: CapabilityRef, right: CapabilityRef) =>
  left.category === right.category && left.name === right.name
const order = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0)

/** The references a definition stands for while the layer it inherits from holds `held`: those it names, as written, then what it inherits by category and name, each once and resident when either says so. */
export function adoptedReferences(
  definition: Pick<AgentDefinition, 'references' | 'inherit'>,
  held: readonly CapabilityRef[],
): readonly AssetReference[] {
  const { references, inherit } = definition
  if (inherit === undefined) return references
  const taken = held.filter(each => inherit.categories.some(one => one === each.category))
  const resident = inherit.resident === true
  const named = references.map(reference =>
    resident && taken.some(each => same(each, reference.capability))
      ? { ...reference, resident }
      : reference,
  )
  const others = taken
    .filter(each => !references.some(reference => same(each, reference.capability)))
    .sort((left, right) => order(left.category, right.category) || order(left.name, right.name))
    .map(({ category, name }) => ({
      capability: { category, name },
      ...(resident ? { resident } : {}),
    }))
  return [...named, ...others]
}
