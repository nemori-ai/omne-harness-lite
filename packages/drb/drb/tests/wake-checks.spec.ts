import {
  settledOnWake,
  NO_CONTRIBUTION,
  type MemberCheck,
  type ResourceKind,
  type ResourceRef,
  type Settled,
} from '@omne-harness/drb-contract'
import { describe, expect, it } from 'vitest'
import { AGENT, ASKER, dir, PERSON, TENANT, valueOf, world } from './world.ts'

const thing = (identity: string): ResourceRef => ({ kind: 'thing', identity })
/** A kind whose members settle a waking as the test says, by the name of the member. */
function thingKind(waking: Readonly<Record<string, () => Promise<Settled>>>): ResourceKind {
  return {
    title: 'Thing',
    reference: 'a thing by its name: {"kind":"thing","identity":"a"}',
    resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a thing' }),
    availability: async () => ({ state: 'ready' }),
    operations: async () => ({ state: 'unsupported', reason: 'a thing is only read' }),
    changes: async () => ({ state: 'query-only', how: 'show reads it again' }),
    contributes: async () => NO_CONTRIBUTION,
    settle: (ref, event) =>
      event === 'wake' ? waking[ref.identity]!() : Promise.resolve({ state: 'done' }),
  }
}
const WAKING = {
  seen: async () => settledOnWake({ state: 'ready' }),
  cut: async () => settledOnWake({ state: 'basis-unavailable', reason: 'the connection is down' }),
  unsaid: async (): Promise<Settled> => ({ state: 'done' }),
  unsettled: async (): Promise<Settled> => ({ state: 'basis-unavailable', reason: 'still busy' }),
  thrown: () => Promise.reject(new Error('boom')),
}
const CHECKS: readonly MemberCheck[] = [
  { member: 'm1' as never, role: 'seen', verified: true },
  { member: 'm2' as never, role: 'cut', verified: false, note: 'the connection is down' },
  {
    member: 'm3' as never,
    role: 'unsaid',
    verified: false,
    note: 'its kind does not say whether it checked',
  },
  { member: 'm4' as never, role: 'unsettled', verified: false, note: 'still busy' },
  { member: 'm5' as never, role: 'thrown', verified: false, note: 'its kind did not answer' },
]

async function sleeping() {
  const w = world(['/hidden'], { kinds: { thing: thingKind(WAKING) } })
  const id = await w.make(
    'Spring',
    Object.keys(WAKING).map(name => [name, thing(name)] as const),
  )
  valueOf(await w.services.use.use(ASKER, AGENT, 'session-1', id, 'u1'))
  valueOf(await w.services.close.sleep(ASKER, PERSON, id))
  const record = async () =>
    valueOf(await w.services.manage.history(ASKER, id, 0, 50)).map(entry => entry.what)
  const owed = async () => {
    const read = await w.store.outbox(TENANT)
    if (read.kind !== 'read') throw new Error('not read')
    return read.value.filter(item => item.kind === 'woke')
  }
  return { ...w, id, record, owed }
}

describe('waking a DRB', () => {
  it('records what each member answered: checked only when its kind says so, and why not otherwise; the whole DRB wakes whatever one member does', async () => {
    const w = await sleeping()
    expect([(await w.record()).at(-1), await w.owed()]).toEqual([
      { kind: 'slept', revision: 1 },
      [],
    ])
    const woke = valueOf(await w.services.close.wake(ASKER, AGENT, w.id))
    expect([woke.drb.life, woke.pending]).toEqual([
      { state: 'open', sleep: 'awake' },
      ['unsettled', 'thrown'],
    ])
    expect((await w.record()).slice(-2)).toEqual([
      { kind: 'woke', revision: 1 },
      { kind: 'checked', members: CHECKS },
    ])
  })

  it('owes those who follow it one event with the checks, and nothing when it was awake already', async () => {
    const w = await sleeping()
    valueOf(await w.services.close.wake(ASKER, AGENT, w.id))
    const seq = (await w.record()).length
    expect(await w.owed()).toEqual([
      {
        id: `woke:${w.id}:${String(seq)}`,
        kind: 'woke',
        drb: w.id,
        seq,
        by: AGENT,
        checks: CHECKS,
        at: expect.any(String),
        outers: [],
      },
    ])
    valueOf(await w.services.close.wake(ASKER, AGENT, w.id))
    expect([(await w.record()).length, (await w.owed()).length]).toEqual([seq, 1])
  })

  it('says of every member that it was not checked when the DRBs cannot be read at the waking, and keeps a settle the storage did not drop', async () => {
    const state = { blind: false, stuck: false }
    const w = world(['/hidden'], {
      kinds: { thing: thingKind(WAKING) },
      over: real => ({
        around: (tenant, ids) =>
          state.blind ? Promise.resolve({ kind: 'unavailable' }) : real.around(tenant, ids),
        following: tenant =>
          state.blind ? Promise.resolve({ kind: 'unavailable' }) : real.following(tenant),
        pending: (tenant, command) =>
          state.stuck && command.kind === 'drop'
            ? Promise.resolve({ kind: 'unknown' })
            : real.pending(tenant, command),
      }),
    })
    const id = await w.make('Spring', [
      ['seen', thing('seen')],
      ['cut', thing('cut')],
    ])
    valueOf(await w.services.close.sleep(ASKER, PERSON, id))
    state.blind = true
    const woke = valueOf(await w.services.close.wake(ASKER, PERSON, id))
    state.blind = false
    const note = 'the DRB storage cannot be read now'
    const last = valueOf(await w.services.manage.history(ASKER, id, 0, 50)).at(-1)
    expect([woke.pending, last?.what]).toEqual([
      ['seen', 'cut'],
      {
        kind: 'checked',
        members: [
          { member: 'm1', role: 'seen', verified: false, note },
          { member: 'm2', role: 'cut', verified: false, note },
        ],
      },
    ])
    valueOf(await w.services.close.sleep(ASKER, PERSON, id))
    state.stuck = true
    expect(valueOf(await w.services.close.wake(ASKER, PERSON, id)).pending).toEqual(['seen', 'cut'])
  })

  it('records an empty check for a DRB of no members, and a kind that answers as revision 2 did as not checked', async () => {
    const w = world()
    const id = await w.make('Empty', [])
    valueOf(await w.services.close.sleep(ASKER, PERSON, id))
    valueOf(await w.services.close.wake(ASKER, PERSON, id))
    const last = valueOf(await w.services.manage.history(ASKER, id, 0, 50)).at(-1)
    expect(last?.what).toEqual({ kind: 'checked', members: [] })
    const drafts = await w.make('Drafts', [['drafts', dir('/drafts')]])
    valueOf(await w.services.close.sleep(ASKER, PERSON, drafts))
    valueOf(await w.services.close.wake(ASKER, PERSON, drafts))
    const checked = valueOf(await w.services.manage.history(ASKER, drafts, 0, 50)).at(-1)
    expect(checked?.what).toEqual({
      kind: 'checked',
      members: [
        {
          member: 'm1',
          role: 'drafts',
          verified: false,
          note: 'its kind does not say whether it checked',
        },
      ],
    })
  })
})
