import type { Bound, Json, OperationSpec } from '@omne-harness/drb-contract'

type JsonObject = { readonly [key: string]: Json }

const items = {
  type: 'array',
  items: { type: 'string' },
  minItems: 1,
  description: 'Ids of items on the canvas.',
}

const refuse = (reason: string): Bound => ({ ok: false, reason })
const isObject = (value: Json): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Reads `{ items, pile? }`: a pile named must be this one, and the items are ids. */
function itemsOf(pile: string, input: Json): readonly string[] | string {
  if (!isObject(input)) return 'the input is an object of named fields'
  const { items: given, pile: named, ...rest } = input
  if (named !== undefined && named !== pile)
    return `this member is the pile ${pile}; it names no other pile`
  const unknown = Object.keys(rest)
  if (unknown.length > 0) return `no field ${unknown.join(', ')}`
  if (!Array.isArray(given) || given.length === 0 || !given.every(each => typeof each === 'string'))
    return 'items is a list of item ids, at least one'
  return given as readonly string[]
}

function bindItems(pile: string, input: Json, then: (items: readonly string[]) => Bound): Bound {
  const read = itemsOf(pile, input)
  return typeof read === 'string' ? refuse(read) : then(read)
}

/** The operations of one pile: look at the canvas, put items into this pile, take items of this pile out of it. */
export function pileOperations(
  pile: string,
  inPile: ReadonlySet<string>,
): readonly OperationSpec[] {
  const parameters = (properties: JsonObject, required: readonly string[]): Json => ({
    type: 'object',
    properties,
    required: [...required],
    additionalProperties: false,
  })
  return [
    {
      name: 'look',
      summary:
        'Read the canvas with this pile on it: its items, where they are and who moved them.',
      parameters: parameters({}, []),
      target: { tool: 'Canvas', command: 'look' },
      bind: input =>
        isObject(input) && Object.keys(input).length === 0
          ? { ok: true, arguments: {} }
          : refuse('look takes no fields'),
      effect: 'internal',
    },
    {
      name: 'put-in',
      summary: 'Put items on the canvas into this pile.',
      parameters: parameters({ items }, ['items']),
      target: { tool: 'Canvas', command: 'pile' },
      bind: input =>
        bindItems(pile, input, given => ({ ok: true, arguments: { pile, items: [...given] } })),
      effect: 'internal',
    },
    {
      name: 'take-out',
      summary: 'Take items out of this pile; they stay on the canvas beside it.',
      parameters: parameters({ items }, ['items']),
      target: { tool: 'Canvas', command: 'arrange' },
      bind: input =>
        bindItems(pile, input, given => {
          const outside = given.filter(item => !inPile.has(item))
          if (outside.length > 0) return refuse(`not in the pile ${pile}: ${outside.join(', ')}`)
          return { ok: true, arguments: { items: given.map(item => ({ item, pile: null })) } }
        }),
      effect: 'internal',
    },
  ]
}
