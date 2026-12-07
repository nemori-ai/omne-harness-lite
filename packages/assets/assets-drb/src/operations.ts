import type { CapabilityId } from '@omne-harness/assets'
import type { Bound, Json, OperationSpec } from '@omne-harness/drb-contract'

type JsonObject = { readonly [key: string]: Json }

const text = { type: 'string' }
const id = {
  type: 'string',
  description: 'Your own id of this one act; the same again to ask what became of it.',
}

type Shape = Readonly<{
  name: 'show' | 'impact' | 'publish' | 'enable' | 'disable'
  summary: string
  fields: Readonly<Record<string, object>>
  required: readonly string[]
}>

const SHAPES: readonly Shape[] = [
  {
    name: 'show',
    summary: 'Read this extension: version, enabled, what it places and whether each is in effect.',
    fields: {},
    required: [],
  },
  {
    name: 'impact',
    summary:
      'What would change if this extension were published from dir, enabled, disabled or removed. Changes nothing.',
    fields: { dir: text, change: { enum: ['publish', 'enable', 'disable', 'remove'] } },
    required: [],
  },
  {
    name: 'publish',
    summary: 'Publish a new version of this extension from dir or a body, and hold it.',
    fields: { id, dir: text, data: {} },
    required: ['id'],
  },
  {
    name: 'enable',
    summary: 'Enable this extension. It takes effect at once.',
    fields: { id },
    required: ['id'],
  },
  {
    name: 'disable',
    summary: 'Disable this extension and keep it.',
    fields: { id },
    required: ['id'],
  },
]

const refuse = (reason: string): Bound => ({ ok: false, reason })
const isObject = (value: Json): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The member's own category and name go into the arguments; a caller naming another extension is refused. */
function bindShape(shape: Shape, capability: CapabilityId, input: Json): Bound {
  if (!isObject(input)) return refuse('the input is an object of named fields')
  const { category, name, ...rest } = input
  if (
    (category !== undefined && category !== capability.category) ||
    (name !== undefined && name !== capability.name)
  )
    return refuse(
      `this member is ${capability.category}:${capability.name}; it names no other extension`,
    )
  const unknown = Object.keys(rest).filter(key => !(key in shape.fields))
  if (unknown.length > 0) return refuse(`${shape.name} has no field ${unknown.join(', ')}`)
  const missing = shape.required.filter(key => rest[key] === undefined)
  if (missing.length > 0) return refuse(`${shape.name} needs ${missing.join(', ')}`)
  return { ok: true, arguments: { ...rest, category: capability.category, name: capability.name } }
}

/** The operations of an asset held as a work object, each the command of the same name of `OmneExtensions`. */
export function extensionOperations(capability: CapabilityId): readonly OperationSpec[] {
  return SHAPES.map(shape => ({
    name: shape.name,
    summary: shape.summary,
    parameters: {
      type: 'object',
      properties: shape.fields as JsonObject,
      required: [...shape.required],
      additionalProperties: false,
    },
    target: { tool: 'OmneExtensions', command: shape.name },
    bind: input => bindShape(shape, capability, input),
    effect: 'internal',
  }))
}
