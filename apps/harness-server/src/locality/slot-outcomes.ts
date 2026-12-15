import { collectAcrossSlots, findAcrossSlots } from './slot-fanout.ts'
import { mergedPages, type SlotPage } from './slot-pages.ts'
import type { SlotAccess, SlotReads } from './slot-reads.ts'
import { matchAsked, type Asked } from './types.ts'

export type Outcome<T, F> = Readonly<{ ok: T }> | Readonly<{ failure: F }>

export type OutcomeRules<F> = Readonly<{
  /** The slot says it has no such thing: another slot may. */
  absent(failure: F): boolean
  /** The slot cannot say now: no slot's silence turns this into an answer. */
  passing(failure: F): boolean
  /** The failure the caller gets when a slot could not be asked or its answer could not be read. */
  lost(diagnostic: string): F
}>

export type SlotRead<F> = Readonly<{
  reads: SlotReads<string> | undefined
  op: string
  rules: OutcomeRules<F>
}>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

function outcomeOf<T, F>(raw: unknown): Outcome<T, F> | undefined {
  if (!isRecord(raw)) return undefined
  if ('ok' in raw) return { ok: raw['ok'] as T }
  return isRecord(raw['failure']) && typeof raw['failure']['kind'] === 'string'
    ? { failure: raw['failure'] as F }
    : undefined
}

function spread<F>(read: SlotRead<F>): Readonly<{ slots: readonly string[]; self: string }> | null {
  const self = read.reads?.self()
  const slots = read.reads?.slots() ?? []
  return self === undefined || slots.length <= 1 ? null : { slots, self }
}

function askOf<T, F, I extends SlotAccess>(
  read: SlotRead<F>,
  self: string,
  input: I,
  local: (input: I) => Promise<Outcome<T, F>>,
): (slot: string) => Promise<Asked<Outcome<T, F>>> {
  return async slot => {
    let outcome: Outcome<T, F> | undefined
    if (slot === self) outcome = await local(input)
    else {
      const asked = await read.reads!.ask(slot, read.op, input)
      if (asked.kind !== 'answered') return asked
      outcome = outcomeOf<T, F>(asked.answer)
      if (outcome === undefined) return { kind: 'unknown', diagnostic: `${slot}: malformed answer` }
    }
    if ('ok' in outcome) return { kind: 'answered', answer: outcome }
    if (read.rules.absent(outcome.failure)) return { kind: 'absent' }
    if (read.rules.passing(outcome.failure))
      return { kind: 'unavailable', diagnostic: `${slot}: ${JSON.stringify(outcome.failure)}` }
    return { kind: 'answered', answer: outcome }
  }
}

function settled<T, F>(
  asked: Asked<Outcome<T, F>>,
  rules: OutcomeRules<F>,
  absent: () => Promise<Outcome<T, F>>,
): Promise<Outcome<T, F>> {
  return matchAsked(asked, {
    answered: outcome => Promise.resolve(outcome),
    absent,
    unavailable: diagnostic => Promise.resolve({ failure: rules.lost(diagnostic) }),
    unknown: diagnostic => Promise.resolve({ failure: rules.lost(diagnostic ?? 'slot_unknown') }),
  })
}

/** A thing one slot keeps: the first slot that has it answers; no slot has it only when every slot says so. */
export async function findOnSlots<T, F>(
  read: SlotRead<F>,
  input: SlotAccess,
  local: (input: SlotAccess) => Promise<Outcome<T, F>>,
  empty: (value: T) => boolean = () => false,
): Promise<Outcome<T, F>> {
  const where = spread(read)
  if (where === null) return local(input)
  const ask = askOf(read, where.self, input, local)
  const asked = await findAcrossSlots(where.slots, where.self, async slot => {
    const said = await ask(slot)
    return said.kind === 'answered' && 'ok' in said.answer && empty(said.answer.ok)
      ? { kind: 'absent' }
      : said
  })
  return settled(asked, read.rules, () => local(input))
}

/** What every slot keeps of one thing, put together; a slot that cannot say makes the whole unknown. */
export async function collectOnSlots<T, F>(
  read: SlotRead<F>,
  input: SlotAccess,
  local: (input: SlotAccess) => Promise<Outcome<readonly T[], F>>,
): Promise<Outcome<readonly T[], F>> {
  const where = spread(read)
  if (where === null) return local(input)
  const ask = askOf(read, where.self, input, local)
  let definite: Outcome<readonly T[], F> | undefined
  const asked = await collectAcrossSlots(where.slots, where.self, async slot => {
    const said = await ask(slot)
    if (said.kind !== 'answered') return said
    if ('ok' in said.answer) return { kind: 'answered', answer: said.answer.ok }
    definite ??= said.answer
    return { kind: 'absent' }
  })
  if (definite !== undefined) return definite
  return settled(
    matchAsked<readonly (readonly T[])[], Asked<Outcome<readonly T[], F>>>(asked, {
      answered: lists => ({ kind: 'answered', answer: { ok: lists.flat() } }),
      absent: () => ({ kind: 'absent' }),
      unavailable: diagnostic => ({ kind: 'unavailable', diagnostic }),
      unknown: diagnostic => ({ kind: 'unknown', diagnostic: diagnostic ?? 'slot_unknown' }),
    }),
    read.rules,
    () => local(input),
  )
}

export type PagedQuery = Readonly<{
  after: string | null
  limit: number
  order: 'ascending' | 'descending'
}>

/** Pages every slot keeps, read as one list in one order; a cursor carries where each slot is. */
export async function pagesOnSlots<E, F>(
  read: SlotRead<F>,
  input: SlotAccess & PagedQuery,
  local: (input: SlotAccess & PagedQuery) => Promise<Outcome<SlotPage<E>, F>>,
  shape: Readonly<{ fingerprint: string; at(entry: E): number; badCursor: F }>,
): Promise<Outcome<SlotPage<E>, F>> {
  const where = spread(read)
  if (where === null) return local(input)
  const merged = await mergedPages<E, F>({
    slots: where.slots,
    fingerprint: shape.fingerprint,
    after: input.after,
    limit: input.limit,
    order: input.order,
    at: shape.at,
    read: async (slot, after, limit) => {
      const ask = askOf(read, where.self, { ...input, after, limit }, local)
      const said = await ask(slot)
      if (said.kind === 'answered') return said.answer
      if (said.kind === 'absent') return { ok: { entries: [], undated: 0, next: null } }
      return { failure: read.rules.lost(said.diagnostic ?? 'slot_unknown') }
    },
  })
  return 'cursor' in merged ? { failure: shape.badCursor } : merged
}
