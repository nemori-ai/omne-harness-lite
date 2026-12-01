import { describe, expect, it } from 'vitest'
import type { DrbId, Instant, PendingSettle } from '@omne-harness/drb-contract'
import { createDrbServices } from '../src/index.ts'
import { directoryKind, kindsOf } from '../src/testing/index.ts'
import { ASKER, inner, PERSON, TENANT, valueOf, world } from './world.ts'

const UNREADABLE = { kind: 'basis-unavailable', reason: 'the DRB storage cannot be read now' }

/** A kind that finishes only once it is let; until then each answer says how many times it was asked. */
function flaky() {
  const state = { stuck: true, asked: 0 }
  const kind = {
    ...directoryKind(),
    settle: async () => {
      state.asked += 1
      return state.stuck
        ? ({ state: 'basis-unavailable', reason: `busy ${String(state.asked)}` } as const)
        : ({ state: 'done' } as const)
    },
  }
  return { state, kind }
}

async function released() {
  const it = flaky()
  const w = world(['/hidden'], { kinds: { flaky: it.kind } })
  const other = await w.make('other', [])
  const id = await w.make('Spring', [
    ['mail', { kind: 'flaky', identity: 'x' }],
    ['odd', { kind: 'broken', identity: 'b' }],
    ['all of other', inner(other)],
  ])
  const basis = valueOf(await w.services.close.impact(ASKER, id, 'release')).basis
  valueOf(await w.services.close.release(ASKER, PERSON, id, basis))
  const pending = async () => valueOf({ kind: 'done', value: await w.store.allPending(TENANT) })
  return { w, id, flaky: it.state, pending }
}

const keyOf = (drb: DrbId, member: string) => ({ drb, member, event: 'release' })
const reasons = (read: Awaited<ReturnType<Awaited<ReturnType<typeof released>>['pending']>>) =>
  read.kind === 'read' ? read.value.map(each => [each.member, each.since, each.reason]) : null

describe('a retry of the settles a close left', () => {
  it('asks each kind again: what finishes is dropped, what does not stays with its new reason and its first time', async () => {
    const { w, id, flaky, pending } = await released()
    const before = await pending()
    const since = (before.kind === 'read' ? before.value : []).map(each => each.since)
    expect(reasons(before)).toEqual([
      ['m1', since[0], 'busy 1'],
      ['m2', since[1], 'its kind did not answer'],
    ])
    const again = await w.services.close.retry(ASKER, PERSON)
    expect([again, reasons(await pending())]).toEqual([
      {
        kind: 'done',
        value: {
          settled: [],
          left: [
            { ...keyOf(id, 'm1'), reason: 'busy 2' },
            { ...keyOf(id, 'm2'), reason: 'its kind did not answer' },
          ],
        },
      },
      [
        ['m1', since[0], 'busy 2'],
        ['m2', since[1], 'its kind did not answer'],
      ],
    ])
    flaky.stuck = false
    const done = await w.services.close.retry(ASKER, PERSON)
    expect([done, reasons(await pending())]).toEqual([
      {
        kind: 'done',
        value: {
          settled: [keyOf(id, 'm1')],
          left: [{ ...keyOf(id, 'm2'), reason: 'its kind did not answer' }],
        },
      },
      [['m2', since[1], 'its kind did not answer']],
    ])
  })

  it('keeps a member whose kind is not there now, naming the kind, and asks nothing when the storage cannot be read', async () => {
    const { w, id, flaky, pending } = await released()
    let minute = 0
    const without = createDrbServices({
      store: w.store,
      kinds: kindsOf({}),
      ports: w.ports.ports,
      clock: {
        now: () => `2026-11-30T11:${String((minute += 1)).padStart(2, '0')}:00.000Z` as Instant,
      },
      mint: () => 'drb_99999999' as DrbId,
      kindTimeoutMs: 200,
    })
    const gone = await without.close.retry(ASKER, PERSON)
    w.store.unreadable(true)
    const asked = flaky.asked
    const blind = await w.services.close.retry(ASKER, PERSON)
    const unsettled = await w.services.close.unsettled(ASKER)
    w.store.unreadable(false)
    expect([gone, blind, unsettled, flaky.asked - asked]).toEqual([
      {
        kind: 'done',
        value: {
          settled: [],
          left: [
            { ...keyOf(id, 'm1'), reason: 'no resource kind "flaky" is there now' },
            { ...keyOf(id, 'm2'), reason: 'no resource kind "broken" is there now' },
          ],
        },
      },
      UNREADABLE,
      UNREADABLE,
      0,
    ])
    expect(reasons(await pending())?.map(([member, , reason]) => [member, reason])).toEqual([
      ['m1', 'no resource kind "flaky" is there now'],
      ['m2', 'no resource kind "broken" is there now'],
    ])
  })
})

describe('the DRBs whose settle is not finished', () => {
  it('names each DRB once, with the roles it waits for, since the earliest, until each is settled', async () => {
    const { w, id, flaky, pending } = await released()
    const read = await pending()
    const kept: readonly PendingSettle[] = read.kind === 'read' ? read.value : []
    const earliest = kept.map(each => each.since).sort()[0]
    const both = await w.services.close.unsettled(ASKER)
    const early = { ...keyOf(id, 'm2'), event: 'sleep', since: '2026-11-30T09:00:00.000Z' }
    await w.store.pending(TENANT, { kind: 'put', pending: { ...early, reason: 'x' } as never })
    const earlier = await w.services.close.unsettled(ASKER)
    flaky.stuck = false
    valueOf(await w.services.close.retry(ASKER, PERSON))
    const one = await w.services.close.unsettled(ASKER)
    const other = await w.services.close.unsettled({ tenant: 'tenant-2' as never, principal: 'p' })
    expect([both, earlier, one, other]).toEqual([
      {
        kind: 'done',
        value: [{ drb: id, title: 'Spring', roles: ['mail', 'odd'], since: earliest }],
      },
      {
        kind: 'done',
        value: [{ drb: id, title: 'Spring', roles: ['mail', 'odd'], since: early.since }],
      },
      { kind: 'done', value: [{ drb: id, title: 'Spring', roles: ['odd'], since: early.since }] },
      { kind: 'done', value: [] },
    ])
  })

  it('a deleted DRB is named by its identity and its members by the roles the pending carries; a retry settles them by the ref it carries, and then none is left', async () => {
    const it = flaky()
    const w = world(['/hidden'], { kinds: { flaky: it.kind } })
    const id = await w.make('Spring', [['mail', { kind: 'flaky', identity: 'x' }]])
    const basis = valueOf(await w.services.close.impact(ASKER, id, 'delete')).basis
    valueOf(await w.services.close.delete(ASKER, PERSON, id, basis))
    const read = await w.store.allPending(TENANT)
    const since = read.kind === 'read' ? read.value[0]?.since : undefined
    const kept = { drb: id, member: 'm1', event: 'delete' }
    const before = await w.services.close.unsettled(ASKER)
    const stuck = await w.services.close.retry(ASKER, PERSON)
    it.state.stuck = false
    const settled = await w.services.close.retry(ASKER, PERSON)
    expect([before, stuck, settled, await w.services.close.unsettled(ASKER)]).toEqual([
      { kind: 'done', value: [{ drb: id, title: id, roles: ['mail'], since }] },
      { kind: 'done', value: { settled: [], left: [{ ...kept, reason: 'busy 2' }] } },
      { kind: 'done', value: { settled: [kept], left: [] } },
      { kind: 'done', value: [] },
    ])
  })

  it('a pending kept before it carried its member is found in the definition as before', async () => {
    const { w, id, flaky } = await released()
    const read = await w.store.allPending(TENANT)
    const old = (read.kind === 'read' ? read.value : []).map(
      ({ ref: _r, role: _o, ...rest }) => rest,
    )
    for (const pending of old) await w.store.pending(TENANT, { kind: 'put', pending })
    flaky.stuck = false
    expect([
      await w.services.close.unsettled(ASKER),
      await w.services.close.retry(ASKER, PERSON),
    ]).toEqual([
      {
        kind: 'done',
        value: [{ drb: id, title: 'Spring', roles: ['mail', 'odd'], since: old[0]?.since }],
      },
      {
        kind: 'done',
        value: {
          settled: [keyOf(id, 'm1')],
          left: [{ ...keyOf(id, 'm2'), reason: 'its kind did not answer' }],
        },
      },
    ])
  })
})
