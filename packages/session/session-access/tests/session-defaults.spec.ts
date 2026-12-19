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
