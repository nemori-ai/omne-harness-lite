import type {
  Adoption,
  DurableEvidence,
  EntryId,
  SessionFailure,
} from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import {
  createFrontPort,
  frontOf,
  LEG_INPUT_TEXT,
  legHandshake,
  type CalledSession,
  type FrontPorts,
} from '../src/index.ts'
import { open, registry, stateOf, T1, T2 } from './world.ts'

type Create = Parameters<FrontPorts<string>['create']>[0]
const DEFINITION = { name: 'coding@1' } as unknown as Adoption
const FITS: DurableEvidence = { owner: 'loops', record: 'live', revision: '1', digest: 'd' }
const ERIN = { principal: 'p-erin', tenant: T1, account: 'acc-erin', login: 'login-erin' }
const CALLED: CalledSession = { kind: 'open', attended: true, definition: DEFINITION }
const LEG = { tenant: 'tenant', session: 'ses_1', leg: 'leg-1' }
const ASKED = { tenant: 'tenant', session: 'ses_1', login: 'login-erin', leg: LEG }

function world(given: Partial<FrontPorts<string>> = {}) {
  const created: Create[] = []
  const begun: unknown[] = []
  const front = createFrontPort<string>({
    caller: async () => ERIN,
    called: async () => CALLED,
    loop: async () => ({ kind: 'selectable', basis: FITS }),
    head: async () => ({ entry: 'e9' as EntryId }),
    async create(input) {
      begun.push('created')
      created.push(input)
      return { ok: null }
    },
    begins: (leg, after) => begun.push([leg, after]),
    ...given,
  })
  return { front, created, begun }
}
const failing = (failure: SessionFailure) => world({ create: async () => ({ failure }) }).front

describe('the front of a call', () => {
  it('is an unattended child of the session on the loop live, begun by the leg; where the session stood is kept before it is there', async () => {
    const { front, created, begun } = world()
    expect(await front(ASKED)).toEqual({ kind: 'opened' })
    const ids = frontOf(T1, 'leg-1')
    const [{ creation, ...where }] = created as [Create]
    expect(where).toEqual({
      tenant: T1,
      session: ids.session,
      operation: ids.create,
      parent: 'ses_1',
    })
    const { initial, relation, ...fixed } = creation
    expect(fixed).toEqual({
      purpose: 'call',
      title: '通话',
      attendance: 'unattended',
      noHandoff: true,
      initialLoop: { name: 'live', basis: FITS },
    })
    expect(relation).toMatchObject({ kind: 'child', parent: 'ses_1' })
    expect(initial).toMatchObject({
      input: ids.input,
      source: 'live.leg',
      said: { leg: legHandshake(LEG) },
      message: { role: 'system_reminder', blocks: [{ text: LEG_INPUT_TEXT }] },
    })
    expect(begun).toEqual([['leg-1', 'e9'], 'created'])
  })

  it('is the same one for the same leg, and another for another leg or tenant', async () => {
    const { front, created } = world()
    await front(ASKED)
    await front(ASKED)
    expect(created[1]).toEqual(created[0])
    const sessions = [frontOf(T1, 'leg-1'), frontOf(T1, 'leg-2'), frontOf(T2, 'leg-1')]
    expect(new Set(sessions.map(({ session }) => session)).size).toBe(3)
  })

  it.each<[string, Partial<FrontPorts<string>>, string]>([
    ['the login may not', { caller: async () => 'denied' }, 'denied'],
    [
      'the session takes no message',
      { called: async () => ({ kind: 'refused', reason: 'archived' }) },
      'archived',
    ],
    [
      'nobody attends the session',
      { called: async () => ({ ...CALLED, attended: false }) },
      'not-allowed',
    ],
    [
      'the loop does not fit',
      { loop: async () => ({ kind: 'refused', reason: 'unfit' }) },
      'unfit',
    ],
  ])('is not made when %s', async (_when, given, reason) => {
    const { front, created } = world(given)
    expect(await front(ASKED)).toEqual({ kind: 'refused', reason })
    expect(created).toEqual([])
  })

  it.each<[string, Partial<FrontPorts<string>>]>([
    ['the login', { caller: async () => 'unavailable' }],
    ['the session', { called: async () => ({ kind: 'unavailable' }) }],
    ['the loop', { loop: async () => ({ kind: 'unavailable' }) }],
    ['the log of the session', { head: async () => 'unavailable' }],
  ])('is asked for again when %s cannot be read now', async (_what, given) => {
    const { front, created } = world(given)
    expect(await front(ASKED)).toEqual({ kind: 'again' })
    expect(created).toEqual([])
  })

  it('is asked for again when it is not known to be there; one made before is this one', async () => {
    const unavailable = { kind: 'unavailable', owner: 'session', diagnostic: 'away' } as const
    expect(await failing(unavailable)(ASKED)).toEqual({ kind: 'again' })
    expect(await failing({ kind: 'conflict' } as SessionFailure)(ASKED)).toEqual({ kind: 'opened' })
    expect(await failing({ kind: 'archived' } as SessionFailure)(ASKED)).toEqual({
      kind: 'refused',
      reason: 'archived',
    })
    expect(await world({ create: async () => 'unavailable' }).front(ASKED)).toEqual({
      kind: 'again',
    })
  })

  it('refused, ends the leg with the reason', async () => {
    const { front } = world({ loop: async () => ({ kind: 'refused', reason: 'unfit' }) })
    const legs = registry(front)
    await open(legs)
    await expect
      .poll(() => stateOf(legs))
      .toMatchObject({
        state: 'ended',
        reason: { kind: 'not-opened', cause: { by: 'session', reason: 'unfit' } },
      })
  })
})
