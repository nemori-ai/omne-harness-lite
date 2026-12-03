import { z } from 'zod'
import type { LoopData } from './loop-record.ts'

export type LoopFieldRule =
  | Readonly<{ form: 'expression'; required: boolean }>
  | Readonly<{ form: 'literal'; required: boolean; accepts: z.ZodType }>

/** The outcomes a node has instead of its entry's own when it writes this literal. */
export type LoopNodeVariant = Readonly<{
  field: string
  equals: LoopData
  outcomes: readonly string[]
}>

/** A variant that waits for a person: when nobody can be waited for, the node leaves by this outcome's exit. */
export type LoopPersonVariant = LoopNodeVariant & Readonly<{ unattended: string }>

/** One kind of node that issues a call: what it asks with, what it may be answered, where it may stand. */
export type LoopNodeEntry = Readonly<{
  fields: Readonly<Record<string, LoopFieldRule>>
  outcomes: readonly string[]
}> &
  (
    | Readonly<{ where: 'top'; variants: readonly (LoopNodeVariant | LoopPersonVariant)[] }>
    | Readonly<{ where: 'anywhere'; variants: readonly LoopNodeVariant[] }>
  )

export type LoopNodeCatalog = Readonly<Record<string, LoopNodeEntry>>

const sameData = (left: LoopData, right: LoopData) => JSON.stringify(left) === JSON.stringify(right)

/** The variant a node is by the literals it writes, if it is one. */
export function loopNodeVariant(
  entry: LoopNodeEntry,
  literals: Readonly<Record<string, LoopData>>,
): LoopNodeVariant | LoopPersonVariant | null {
  return (
    entry.variants.find(
      ({ field, equals }) => Object.hasOwn(literals, field) && sameData(literals[field]!, equals),
    ) ?? null
  )
}

const expression = (required: boolean): LoopFieldRule => ({ form: 'expression', required })
const literal = (accepts: z.ZodType, required = false): LoopFieldRule => ({
  form: 'literal',
  required,
  accepts,
})

/** The nodes a loop definition may use. */
export const LOOP_DEFINITION_CATALOG = {
  take: {
    where: 'top',
    fields: { wait: literal(z.literal(true)) },
    outcomes: ['taken'],
    variants: [
      { field: 'wait', equals: true, outcomes: ['taken', 'nobody'], unattended: 'nobody' },
    ],
  },
  model: {
    where: 'top',
    fields: {},
    outcomes: [
      'reply',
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
  act: { where: 'top', fields: { actions: expression(true) }, outcomes: ['done'], variants: [] },
  compact: { where: 'top', fields: {}, outcomes: ['done'], variants: [] },
  extend: {
    where: 'anywhere',
    fields: {
      point: literal(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/u), true),
      side: literal(z.enum(['before', 'after']), true),
      object: expression(true),
    },
    outcomes: ['passed'],
    variants: [{ field: 'side', equals: 'before', outcomes: ['passed', 'vetoed'] }],
  },
  tool: {
    where: 'anywhere',
    fields: { name: expression(true), arguments: expression(false) },
    outcomes: ['result', 'failed', 'blocked'],
    variants: [],
  },
  finish: {
    where: 'top',
    fields: { reply: expression(false) },
    outcomes: ['vetoed'],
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
    variants: [{ field: 'vetoable', equals: true, outcomes: ['vetoed'] }],
  },
} as const satisfies LoopNodeCatalog
