import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import {
  collectOnSlots,
  findOnSlots,
  pagesOnSlots,
  type Asked,
  type OutcomeRules,
  type SlotAccess,
  type SlotReads,
} from '../../src/locality/index.ts'

type Failure = Readonly<{ kind: string; diagnostic?: string }>
type Said = Asked<unknown>

const TENANT = (() => {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
      account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
    }),
  )
  if (!parsed.ok) throw new Error('bad tenant fixture')
  return parsed.value
})()

const ACCESS: SlotAccess = { principal: { who: 'p' }, tenant: TENANT, call: 'mcall_1' }

const RULES: OutcomeRules<Failure> = {
  absent: failure => failure.kind === 'not-found',
  passing: failure => failure.kind === 'unavailable',
  lost: diagnostic => ({ kind: 'lost', diagnostic }),
}

/** Three slots; this process is worker-1 and the others answer from the table. */
function readsOf(table: Readonly<Record<string, Said>>): SlotReads<string> & { asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    slots: () => ['worker-1', 'worker-2', 'worker-3'],
    self: () => 'worker-1',
    ask: async slot => {
      asked.push(slot)
      return table[slot] ?? { kind: 'unknown', diagnostic: 'no row' }
    },
    withdraw: () => undefined,
  }
}

const ok = (value: unknown): Said => ({ kind: 'answered', answer: { ok: value } })
const failed = (failure: Failure): Said => ({ kind: 'answered', answer: { failure } })
const NOT_FOUND = { failure: { kind: 'not-found' } } as const
const NOT_FOUND_SAID: Said = { kind: 'answered', answer: NOT_FOUND }

describe('reads of every slot keep the four answers apart (W3-2 NoWrongDefinite)', () => {
  it('one process alone answers by itself and asks no slot', async () => {
    const reads = { ...readsOf({}), slots: () => ['worker-1'] }
    const found = await findOnSlots({ reads, op: 'x', rules: RULES }, ACCESS, async () => ({
      ok: 'here',
    }))
    expect(found).toEqual({ ok: 'here' })
    const none = await findOnSlots(
      { reads: undefined, op: 'x', rules: RULES },
      ACCESS,
      async () => NOT_FOUND,
    )
    expect(none).toEqual(NOT_FOUND)
  })

  it('the slot that keeps the thing answers when this slot has none', async () => {
    const reads = readsOf({ 'worker-2': failed({ kind: 'not-found' }), 'worker-3': ok('there') })
    const found = await findOnSlots({ reads, op: 'x', rules: RULES }, ACCESS, async () => NOT_FOUND)
    expect(found).toEqual({ ok: 'there' })
  })

  it('a slot that cannot say makes the answer unavailable, never "no such thing"', async () => {
    for (const silent of [
      { kind: 'unavailable', diagnostic: 'unit_holder_down' } as const,
      { kind: 'unknown', diagnostic: 'unit_holder_unreachable' } as const,
      failed({ kind: 'unavailable', diagnostic: 'store down' }),
      { kind: 'answered', answer: 'not an outcome' } as const,
    ]) {
      const reads = readsOf({ 'worker-2': failed({ kind: 'not-found' }), 'worker-3': silent })
      const found = await findOnSlots(
        { reads, op: 'x', rules: RULES },
        ACCESS,
        async () => NOT_FOUND,
      )
      expect(found).toMatchObject({ failure: { kind: 'lost' } })
    }
  })

  it('no slot has it only when every slot says so', async () => {
    const reads = readsOf({
      'worker-2': failed({ kind: 'not-found' }),
      'worker-3': failed({ kind: 'not-found' }),
    })
    const found = await findOnSlots({ reads, op: 'x', rules: RULES }, ACCESS, async () => NOT_FOUND)
    expect(found).toEqual(NOT_FOUND)
  })

  it('a definite refusal of a slot is passed on as it is', async () => {
    const reads = readsOf({
      'worker-2': failed({ kind: 'denied' }),
      'worker-3': failed({ kind: 'not-found' }),
    })
    const found = await findOnSlots({ reads, op: 'x', rules: RULES }, ACCESS, async () => NOT_FOUND)
    expect(found).toEqual({ failure: { kind: 'denied' } })
  })

  it('an empty answer here does not hide what another slot keeps', async () => {
    const reads = readsOf({ 'worker-2': ok([]), 'worker-3': ok(['a']) })
    const found = await findOnSlots(
      { reads, op: 'x', rules: RULES },
      ACCESS,
      async () => ({ ok: [] as string[] }),
      list => (list as string[]).length === 0,
    )
    expect(found).toEqual({ ok: ['a'] })
  })

  it('collecting puts every slot together and stops at one that cannot say', async () => {
    const all = await collectOnSlots<string, Failure>(
      { reads: readsOf({ 'worker-2': ok(['b']), 'worker-3': ok(['c']) }), op: 'x', rules: RULES },
      ACCESS,
      async () => ({ ok: ['a'] }),
    )
    expect(all).toEqual({ ok: ['a', 'b', 'c'] })
    const partial = await collectOnSlots<string, Failure>(
      {
        reads: readsOf({ 'worker-2': ok(['b']), 'worker-3': { kind: 'unknown' } }),
        op: 'x',
        rules: RULES,
      },
      ACCESS,
      async () => ({ ok: ['a'] }),
    )
    expect(partial).toMatchObject({ failure: { kind: 'lost' } })
  })

  it('pages of every slot come back as one list, and a silent slot fails the page', async () => {
    type Fact = Readonly<{ at: number }>
    const page = (entries: Fact[]): Said => ok({ entries, undated: 0, next: null })
    const shape = {
      fingerprint: 'q',
      at: (fact: Fact) => fact.at,
      badCursor: { kind: 'bad-cursor' },
    }
    const query = { ...ACCESS, after: null, limit: 10, order: 'ascending' as const }
    const merged = await pagesOnSlots<Fact, Failure>(
      {
        reads: readsOf({ 'worker-2': page([{ at: 2 }]), 'worker-3': page([{ at: 1 }]) }),
        op: 'x',
        rules: RULES,
      },
      query,
      async () => ({ ok: { entries: [{ at: 3 }], undated: 1, next: null } }),
      shape,
    )
    expect(merged).toEqual({
      ok: { entries: [{ at: 1 }, { at: 2 }, { at: 3 }], undated: 1, next: null },
    })
    const silent = await pagesOnSlots<Fact, Failure>(
      {
        reads: readsOf({
          'worker-2': page([]),
          'worker-3': { kind: 'unavailable', diagnostic: 'down' },
        }),
        op: 'x',
        rules: RULES,
      },
      query,
      async () => ({ ok: { entries: [], undated: 0, next: null } }),
      shape,
    )
    expect(silent).toMatchObject({ failure: { kind: 'lost' } })
    const forged = await pagesOnSlots<Fact, Failure>(
      { reads: readsOf({}), op: 'x', rules: RULES },
      { ...query, after: 'forged' },
      async () => ({ ok: { entries: [], undated: 0, next: null } }),
      shape,
    )
    expect(forged).toEqual({ failure: { kind: 'bad-cursor' } })
  })
})

describe('the edges of reading every slot', () => {
  const here = async () => ({ ok: 'here' })

  it('reads here only when this process holds no slot or is the only slot', async () => {
    const lone = readsOf({ 'worker-2': ok('there') })
    for (const reads of [
      { ...lone, self: () => undefined },
      { ...lone, slots: () => ['worker-1'] },
    ]) {
      expect(
        await findOnSlots<string, Failure>({ reads, op: 'x', rules: RULES }, ACCESS, here),
      ).toEqual({
        ok: 'here',
      })
      expect(
        await collectOnSlots<string, Failure>(
          { reads, op: 'x', rules: RULES },
          ACCESS,
          async () => ({
            ok: ['here'],
          }),
        ),
      ).toEqual({ ok: ['here'] })
    }
    expect(lone.asked).toEqual([])
  })

  it('takes an answer that is not an outcome, or a failure without its kind, as lost, never as a value', async () => {
    const notFound = async () => NOT_FOUND
    for (const odd of [null, 'ok', { failure: 'not-found' }, { failure: { reason: 'x' } }]) {
      const said = await findOnSlots<string, Failure>(
        {
          reads: readsOf({
            'worker-2': { kind: 'answered', answer: odd },
            'worker-3': NOT_FOUND_SAID,
          }),
          op: 'x',
          rules: RULES,
        },
        ACCESS,
        notFound,
      )
      expect(said).toEqual({ failure: { kind: 'lost', diagnostic: 'worker-2: malformed answer' } })
    }
  })

  it('keeps what a slot that answered unknown said, and says slot_unknown only when it said nothing', async () => {
    const notFound = async () => NOT_FOUND
    const findWith = (said: Said) =>
      findOnSlots<string, Failure>(
        { reads: readsOf({ 'worker-2': said, 'worker-3': NOT_FOUND_SAID }), op: 'x', rules: RULES },
        ACCESS,
        notFound,
      )
    expect(await findWith({ kind: 'unknown', diagnostic: 'peer gone' })).toEqual({
      failure: { kind: 'lost', diagnostic: 'peer gone' },
    })
    expect(await findWith({ kind: 'unknown' })).toEqual({
      failure: { kind: 'lost', diagnostic: 'slot_unknown' },
    })
    const collectWith = (said: Said) =>
      collectOnSlots<string, Failure>(
        { reads: readsOf({ 'worker-2': said, 'worker-3': ok([]) }), op: 'x', rules: RULES },
        ACCESS,
        async () => ({ ok: [] }),
      )
    expect(await collectWith({ kind: 'unknown', diagnostic: 'peer gone' })).toEqual({
      failure: { kind: 'lost', diagnostic: 'peer gone' },
    })
    expect(await collectWith({ kind: 'unknown' })).toEqual({
      failure: { kind: 'lost', diagnostic: 'slot_unknown' },
    })
    expect(await collectWith({ kind: 'unavailable', diagnostic: 'down' })).toEqual({
      failure: { kind: 'lost', diagnostic: 'down' },
    })
  })

  it('pages a slot that has none of it as an empty page, not as a failure', async () => {
    type Fact = Readonly<{ at: number }>
    const shape = {
      fingerprint: 'q',
      at: (fact: Fact) => fact.at,
      badCursor: { kind: 'bad-cursor' },
    }
    const merged = await pagesOnSlots<Fact, Failure>(
      {
        reads: readsOf({
          'worker-2': NOT_FOUND_SAID,
          'worker-3': ok({ entries: [{ at: 1 }], undated: 0, next: null }),
        }),
        op: 'x',
        rules: RULES,
      },
      { ...ACCESS, after: null, limit: 10, order: 'ascending' },
      async () => ({ ok: { entries: [{ at: 2 }], undated: 0, next: null } }),
      shape,
    )
    expect(merged).toEqual({ ok: { entries: [{ at: 1 }, { at: 2 }], undated: 0, next: null } })
  })
})
