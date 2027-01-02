import {
  CONVERSATION_REQUEST_PARAMETERS,
  DECISION_GUIDANCE,
  NAMED_CALL_PARAMETERS,
  readOutputSchema,
  type ModelKind,
} from '@omne-harness/model-contract'
import { z } from 'zod'
import type { LoopData } from './loop-record.ts'

export type LoopFieldRule =
  | Readonly<{ form: 'expression'; required: boolean }>
  | Readonly<{ form: 'literal'; required: boolean; accepts: z.ZodType }>

/** The outcomes a node has instead of its entry's own when it writes this literal, or any list in the field. */
export type LoopNodeVariant = Readonly<{ field: string; outcomes: readonly string[] }> &
  (Readonly<{ equals: LoopData }> | Readonly<{ listed: true }>)

/** A variant that waits for a person: when nobody can be waited for, the node leaves by this outcome's exit. */
export type LoopPersonVariant = LoopNodeVariant & Readonly<{ unattended: string }>

/** One thing a kind of node needs the Agent definition of its loop to give: fixed, or named by a field. */
export type LoopNodeUse =
  | Readonly<{ of: 'tool'; name: string }>
  | Readonly<{ of: 'tool' | 'definition' | 'workflow'; field: string }>
  | Readonly<{ of: 'model'; kind: ModelKind; field?: string }>

export type LoopAnswerRule = Readonly<{ on: string; at: readonly string[] }> &
  (Readonly<{ fields: readonly string[] }> | Readonly<{ shapedBy: string }>)

/** One kind of node that issues a call: what it asks with, what it may be answered (each key of its literal field `named` is one more outcome), where it may stand, what it uses. */
export type LoopNodeEntry = Readonly<{
  fields: Readonly<Record<string, LoopFieldRule>>
  outcomes: readonly string[]
  named?: string
  exclusive?: readonly string[]
  uses: readonly LoopNodeUse[]
  answers?: readonly LoopAnswerRule[]
}> &
  (
    | Readonly<{ where: 'top'; variants: readonly (LoopNodeVariant | LoopPersonVariant)[] }>
    | Readonly<{ where: 'anywhere'; variants: readonly LoopNodeVariant[] }>
  )

export type LoopNodeCatalog = Readonly<Record<string, LoopNodeEntry>>

export function narrowLoopCatalog(
  catalog: LoopNodeCatalog,
  narrowing: Readonly<{
    kinds: readonly string[]
    without: readonly string[]
    required: Readonly<Record<string, readonly string[]>>
  }>,
): LoopNodeCatalog {
  const without = new Set(narrowing.without)
  const entries = narrowing.kinds.map(kind => {
    const entry = catalog[kind]
    if (entry === undefined) throw new TypeError(`the catalog has no node of kind ${kind}`)
    const required = narrowing.required[kind] ?? []
    const missing = required.find(name => entry.fields[name] === undefined)
    if (missing !== undefined) throw new TypeError(`a node of kind ${kind} has no field ${missing}`)
    const fields = Object.entries(entry.fields)
      .filter(([name]) => !without.has(name))
      .map(([name, rule]) => [name, required.includes(name) ? { ...rule, required: true } : rule])
    const variants = entry.variants.filter(variant => !without.has(variant.field))
    return [
      kind,
      { ...entry, fields: Object.fromEntries(fields), variants } as LoopNodeEntry,
    ] as const
  })
  return Object.freeze(Object.fromEntries(entries))
}

const sameData = (left: LoopData, right: LoopData) => JSON.stringify(left) === JSON.stringify(right)

/** The variant a node is by the literals it writes, if it is one. */
export function loopNodeVariant(
  entry: LoopNodeEntry,
  literals: Readonly<Record<string, LoopData>>,
): LoopNodeVariant | LoopPersonVariant | null {
  return (
    entry.variants.find(variant => {
      const written = literals[variant.field] ?? null
      return 'listed' in variant ? Array.isArray(written) : sameData(written, variant.equals)
    }) ?? null
  )
}

export function loopNodeOutcomes(
  entry: LoopNodeEntry,
  literals: Readonly<Record<string, LoopData>>,
): readonly string[] {
  const own = (loopNodeVariant(entry, literals) ?? entry).outcomes
  return entry.named === undefined ? own : [...Object.keys(literals[entry.named] ?? {}), ...own]
}

const DECIDE_ENDS = ['refused', 'failed', 'blocked']
const QUESTION_NAME = /^[a-z][a-z0-9_]{0,63}$/u
const OPTIONS = z
  .record(z.string().regex(QUESTION_NAME), DECISION_GUIDANCE)
  .refine(options => Object.keys(options).length >= 2)
  .refine(options => !Object.keys(options).some(name => DECIDE_ENDS.includes(name)))
const QUESTIONS = NAMED_CALL_PARAMETERS.decide.shape.ask.shape.questions.refine(
  questions => Object.keys(questions).length >= 1,
)

const SOURCES = z.array(z.string().min(1)).min(1)
const DETACHED = { field: 'detach', equals: true, outcomes: ['backgrounded', 'failed', 'blocked'] }

const OUTPUT = z.record(z.string(), z.json()).superRefine((schema, ctx) => {
  const read = readOutputSchema(schema)
  if ('failure' in read) ctx.addIssue({ code: 'custom', message: read.failure })
})

const expression = (required: boolean): LoopFieldRule => ({ form: 'expression', required })
const literal = (accepts: z.ZodType, required = false): LoopFieldRule => ({
  form: 'literal',
  required,
  accepts,
})

const namedFields = (
  parameters: z.ZodObject,
  written: Readonly<Record<string, LoopFieldRule>> = {},
): Readonly<Record<string, LoopFieldRule>> =>
  Object.fromEntries(
    Object.entries(parameters.shape).map(([name, takes]) => [
      name,
      written[name] ?? expression(!(takes as z.ZodType).safeParse(undefined).success),
    ]),
  )

export const LOOP_DISPATCH_FIELDS = [
  'dispatch',
  'session',
  'state',
  'report',
  'reportIs',
  'truncated',
  'value',
  'changes',
  'without',
  'expectation',
] as const
const dispatched = (on: string): LoopAnswerRule => ({
  on,
  at: ['data'],
  fields: LOOP_DISPATCH_FIELDS,
})
const byOutput: LoopAnswerRule = { on: 'reply', at: ['value'], shapedBy: 'output' }

/** The nodes a loop definition may use. */
export const LOOP_DEFINITION_CATALOG = {
  take: {
    where: 'top',
    fields: {
      wait: literal(z.union([z.literal(true), SOURCES])),
      most: literal(z.number().int().positive()),
    },
    outcomes: ['taken'],
    uses: [],
    variants: [
      { field: 'wait', equals: true, outcomes: ['taken', 'nobody'], unattended: 'nobody' },
      { field: 'wait', listed: true, outcomes: ['taken', 'unreachable'] },
    ],
  },
  model: {
    where: 'top',
    fields: namedFields(CONVERSATION_REQUEST_PARAMETERS, { output: literal(OUTPUT) }),
    uses: [{ of: 'model', kind: 'llm' }],
    answers: [byOutput],
    outcomes: [
      'reply',
      'truncated',
      'interrupted',
      'no_reply',
      'not_taken',
      'rejected',
      'needs_compaction',
      'lost',
      'blocked',
    ],
    variants: [],
  },
  act: {
    where: 'top',
    fields: { actions: expression(true) },
    outcomes: ['done'],
    uses: [],
    variants: [],
  },
  compact: { where: 'top', fields: {}, outcomes: ['done'], uses: [], variants: [] },
  extend: {
    where: 'anywhere',
    fields: {
      point: literal(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u), true),
      side: literal(z.enum(['before', 'after']), true),
      object: expression(true),
    },
    outcomes: ['passed'],
    uses: [],
    variants: [{ field: 'side', equals: 'before', outcomes: ['passed', 'vetoed'] }],
  },
  tool: {
    where: 'anywhere',
    fields: {
      name: expression(true),
      arguments: expression(false),
      detach: literal(z.literal(true)),
    },
    outcomes: ['result', 'failed', 'blocked'],
    uses: [{ of: 'tool', field: 'name' }],
    variants: [DETACHED],
  },
  code: {
    where: 'anywhere',
    fields: { program: literal(z.string().min(1), true), input: expression(false) },
    outcomes: ['result', 'failed', 'blocked'],
    uses: [{ of: 'tool', name: 'Code' }],
    variants: [],
  },
  runtime_context: {
    where: 'anywhere',
    fields: { blocks: expression(true) },
    outcomes: ['read', 'refused', 'unavailable'],
    uses: [],
    variants: [],
  },
  media: {
    where: 'anywhere',
    fields: { ref: expression(true), as: literal(z.enum(['original', 'text']), true) },
    outcomes: ['result', 'failed', 'blocked'],
    uses: [],
    variants: [],
  },
  chat: {
    where: 'anywhere',
    fields: namedFields(NAMED_CALL_PARAMETERS.chat, { output: literal(OUTPUT) }),
    outcomes: ['reply', 'failed', 'blocked'],
    uses: [{ of: 'model', kind: 'llm' }],
    answers: [byOutput],
    variants: [],
  },
  decide: {
    where: 'anywhere',
    fields: {
      model: expression(false),
      name: literal(z.string().regex(QUESTION_NAME)),
      state: expression(true),
      instructions: expression(true),
      options: literal(OPTIONS, true),
      questions: literal(QUESTIONS),
    },
    outcomes: DECIDE_ENDS,
    named: 'options',
    uses: [{ of: 'model', kind: 'decisions', field: 'model' }],
    variants: [],
  },
  generate: {
    where: 'anywhere',
    fields: namedFields(NAMED_CALL_PARAMETERS.generate),
    outcomes: ['made', 'failed', 'blocked'],
    uses: [{ of: 'model', kind: 'generation' }],
    variants: [],
  },
  embed: {
    where: 'anywhere',
    fields: namedFields(NAMED_CALL_PARAMETERS.embed),
    outcomes: ['placed', 'failed', 'blocked'],
    uses: [{ of: 'model', kind: 'embedding' }],
    variants: [],
  },
  rerank: {
    where: 'anywhere',
    fields: namedFields(NAMED_CALL_PARAMETERS.rerank),
    outcomes: ['ranked', 'failed', 'blocked'],
    uses: [{ of: 'model', kind: 'rerank' }],
    variants: [],
  },
  live_open: {
    where: 'anywhere',
    fields: {
      model: expression(false),
      instructions: expression(true),
      history: expression(false),
      conversation: literal(z.literal(true)),
      voice: expression(false),
      media: expression(false),
      asks: expression(false),
    },
    exclusive: ['conversation', 'history'],
    outcomes: ['opened', 'failed', 'blocked'],
    uses: [{ of: 'model', kind: 'live' }],
    variants: [],
  },
  live_say: {
    where: 'anywhere',
    fields: {
      call: expression(true),
      use: literal(z.enum(['directive', 'context', 'speak']), true),
      about: expression(false),
      content: expression(true),
    },
    outcomes: ['taken', 'seen', 'refused', 'unavailable'],
    uses: [],
    variants: [],
  },
  live_end: {
    where: 'anywhere',
    fields: { call: expression(true) },
    outcomes: ['requested', 'settled', 'unavailable'],
    uses: [],
    variants: [],
  },
  live_relay: {
    where: 'anywhere',
    fields: {
      call: expression(true),
      heard: expression(false),
      wake: expression(false),
      errand: expression(false),
    },
    outcomes: ['given', 'refused'],
    uses: [],
    variants: [],
  },
  agent: {
    where: 'anywhere',
    fields: {
      mode: literal(z.enum(['delegate', 'spawn'])),
      agent: expression(false),
      instruction: expression(true),
      loop: expression(false),
      model: expression(false),
      effort: expression(false),
      expectation: expression(false),
      shape: literal(OUTPUT),
      isolated: literal(z.boolean()),
      name: expression(false),
      detach: literal(z.literal(true)),
    },
    outcomes: ['report', 'failed', 'withdrawn', 'blocked'],
    uses: [
      { of: 'tool', name: 'Agents' },
      { of: 'definition', field: 'agent' },
    ],
    answers: [
      dispatched('report'),
      { on: 'report', at: ['data', 'report'], fields: [] },
      { on: 'report', at: ['data', 'value'], shapedBy: 'shape' },
    ],
    variants: [DETACHED],
  },
  select_loop: {
    where: 'anywhere',
    fields: { loop: expression(true) },
    outcomes: ['selected', 'refused', 'blocked', 'unavailable', 'unknown'],
    uses: [{ of: 'tool', name: 'Loops' }],
    variants: [],
  },
  workflow: {
    where: 'anywhere',
    fields: {
      name: expression(true),
      input: expression(true),
      detach: literal(z.literal(true)),
    },
    outcomes: ['result', 'failed', 'withdrawn', 'blocked'],
    uses: [
      { of: 'tool', name: 'DynamicWorkflow' },
      { of: 'workflow', field: 'name' },
    ],
    answers: [dispatched('result'), { on: 'result', at: ['data', 'report'], fields: [] }],
    variants: [DETACHED],
  },
  finish: {
    where: 'top',
    fields: { reply: expression(false) },
    outcomes: ['vetoed'],
    uses: [],
    variants: [],
  },
  fail: {
    where: 'top',
    fields: {
      reason: expression(true),
      cause: literal(z.literal('cannot-fit')),
      vetoable: literal(z.literal(true)),
    },
    outcomes: [],
    uses: [],
    variants: [{ field: 'vetoable', equals: true, outcomes: ['vetoed'] }],
  },
} as const satisfies LoopNodeCatalog
