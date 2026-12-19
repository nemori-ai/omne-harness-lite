import type { SessionId } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import { DEFINITION, createWorld, fixtureLogin, loginIdentity } from './fixtures/world.ts'

const signal = new AbortController().signal
const as = <P>(principal: P) => ({ principal, messageId: 'm-1', signal })
const ALICE = fixtureLogin('a')

describe('read-session-defaults', () => {
  it('names the definition a creation without a name takes', async () => {
    const world = createWorld({ defaultDefinition: DEFINITION })
    expect(
      await world.contribution.operations['read-session-defaults'](as(loginIdentity(ALICE)), {
        tenant: ALICE.tenant,
      }),
    ).toEqual({ outcome: 'succeeded', body: { definition: DEFINITION } })
  })

  it('answers null where the deployment set no default', async () => {
    const world = createWorld()
    expect(
      await world.contribution.operations['read-session-defaults'](as(loginIdentity(ALICE)), {
        tenant: ALICE.tenant,
      }),
    ).toEqual({ outcome: 'succeeded', body: { definition: null } })
  })

  it('a login that is no member of the tenant is denied before it learns the default', async () => {
    const world = createWorld({ defaultDefinition: DEFINITION })
    const stranger = fixtureLogin('b')
    expect(
      await world.contribution.operations['read-session-defaults'](as(loginIdentity(stranger)), {
        tenant: ALICE.tenant,
      }),
    ).toEqual({ outcome: 'denied' })
  })
})

describe('read-session-place', () => {
  const SESSION = 'a'.repeat(64) as SessionId
  const TIP = 'b'.repeat(64) as SessionId
  const read = (world: ReturnType<typeof createWorld>, who = ALICE) =>
    world.contribution.operations['read-session-place'](as(loginIdentity(who)), {
      tenant: ALICE.tenant,
      session: SESSION,
    })

  it('answers the conversation the session belongs to, the session before it and its parent, as the list places it', async () => {
    const world = createWorld()
    world.listing.place({ ok: { conversation: TIP, earlier: null, parent: SESSION } })
    expect(await read(world)).toEqual({
      outcome: 'succeeded',
      body: { conversation: TIP, earlier: null, parent: SESSION },
    })
    expect(world.listing.places()).toMatchObject([{ tenant: ALICE.tenant, session: SESSION }])
    expect(world.listing.places()[0]?.principal).toMatchObject({ kind: 'acting-for-tenant' })
  })

  it.each(['denied', 'basis-unavailable'] as const)(
    'answers %s as the list does',
    async refused => {
      const world = createWorld()
      world.listing.place({ refused })
      expect(await read(world)).toEqual({ outcome: refused })
    },
  )

  it('a thrown list and a missing one are a basis that cannot be read; a login of another tenant is denied unasked', async () => {
    const world = createWorld()
    world.listing.place('throw')
    expect(await read(world)).toEqual({ outcome: 'basis-unavailable' })
    world.remove('listing')
    expect(await read(world)).toEqual({ outcome: 'basis-unavailable' })
    const other = createWorld()
    expect(await read(other, fixtureLogin('b'))).toEqual({ outcome: 'denied' })
    expect(other.listing.places()).toEqual([])
  })
})
