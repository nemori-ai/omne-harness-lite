import { z } from 'zod'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'

export const canvasAdoption = describedAdoption({
  owner: '@omne-harness/canvas-tools',
  name: 'canvas-protocol',
  revision: '1',
  changes:
    'One declaration with the command named in the call; who moved a thing comes from the call; the operations of canvas/v1 without the tenant and the canvas.',
})
const vocabulary = describedAdoption({
  owner: '@omne-harness/canvas-tools',
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
const limits = {
  maxBytes: 262_144,
  maxDepth: 16,
  maxItems: 1024,
  maxMembers: 64,
  maxStringLength: 4096,
  maxNumberLength: 32,
}

export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('Canvas protocol JSON is not bounded')
  return read.value
}

export const canvasCommandNames = [
  'help',
  'look',
  'away',
  'kinds',
  'place',
  'arrange',
  'take',
  'pile',
  'scatter',
  'lock',
  'unlock',
] as const
export type CanvasCommandName = (typeof canvasCommandNames)[number]

/* The shapes of canvas/v1 without the tenant and the canvas: what is in range is the canvas's to answer. */
const text = z.string()
const count = z.int().min(0)
const positive = z.int().min(1)
const spot = z.strictObject({ x: count, y: count })
const size = z.strictObject({ width: positive, height: positive })
const reference = z.strictObject({ kind: text, ref: text })
const items = z.array(text)

const shapes = {
  help: z.strictObject({ name: z.enum(canvasCommandNames).optional() }),
  look: z.strictObject({}),
  away: z.strictObject({ limit: positive.optional(), before: count.optional() }),
  kinds: z.strictObject({}),
  place: z.strictObject({
    reference,
    at: spot.optional(),
    near: spot.optional(),
    size: size.optional(),
  }),
  arrange: z.strictObject({
    items: z
      .array(
        z.strictObject({
          item: text,
          at: spot.optional(),
          size: size.nullable().optional(),
          top: z.literal(true).optional(),
          pile: text.nullable().optional(),
        }),
      )
      .optional(),
    piles: z
      .array(z.strictObject({ pile: text, at: spot.optional(), name: text.nullable().optional() }))
      .optional(),
  }),
  take: z.strictObject({ items }),
  pile: z.strictObject({ pile: text, items, at: spot.optional() }),
  scatter: z.strictObject({ pile: text }),
  lock: z.strictObject({ items }),
  unlock: z.strictObject({ items }),
} as const satisfies Record<CanvasCommandName, z.ZodType>

export type CanvasArguments = {
  [K in CanvasCommandName]: Readonly<{ command: K; params: z.output<(typeof shapes)[K]> }>
}[CanvasCommandName]
export type ArgumentsOf<K extends CanvasCommandName> = Extract<CanvasArguments, { command: K }>

export const canvasSummaries: Readonly<Record<CanvasCommandName, string>> = {
  help: 'Read command usage and how to author a canvas app.',
  look: 'Read the sheet, items, piles, last movers, and current revision.',
  away: 'List items taken off the canvas, newest first.',
  kinds: 'List item kinds allowed on the canvas and their reference format.',
  place:
    'Place or restore one reference on the canvas (at, near, or beside the agent seat; no-op if already on the canvas).',
  arrange:
    'Batch update items (move, resize or size=null, bring to top, set pile or pile=null) and move or rename piles.',
  take: 'Remove items from the canvas without deleting the underlying objects.',
  pile: 'Group items into the pile with this id (created if absent).',
  scatter: 'Spread a pile out to nearby free spots and remove the pile.',
  lock: 'Lock items against moving, resizing, piling, or removal.',
  unlock: 'Unlock items.',
}

export function canvasContract(name: CanvasCommandName): ParameterContract {
  const document = z.toJSONSchema(shapes[name])
  const { $schema: _dialect, ...schema } = document as Record<string, unknown>
  return { schema: tree(schema), vocabulary, descriptions: [] }
}

const strictJson = createDefaultParameterCodec(limits)

/** Parses one command's params. A field the command does not have is invalid: it is never dropped silently. */
export function canvasParameterCodec(name: CanvasCommandName): ParameterCodec<CanvasArguments> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: canvasAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const parsed = shapes[name].safeParse(JSON.parse(writeJsonText(read.ok)))
      if (!parsed.success) {
        const problems = parsed.error.issues.map(({ path, message }) =>
          path.length === 0 ? message : `${path.join('.')}: ${message}`,
        )
        return fail({ kind: 'invalid', reason: problems.join('; ') })
      }
      return succeed({ command: name, params: parsed.data } as CanvasArguments)
    },
  }
}
