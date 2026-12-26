import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import { whoAsks } from '../../../src/rows/tool-runtime/who-asks.ts'

const tenantOf = (letter: string) => {
  const text = { organization: `org_${letter.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }
  const read = tenantCodec.parse(JSON.stringify(text))
  if (!read.ok) throw new Error('fixture tenant')
  return read.value
}
const OURS = tenantOf('a')
const THEIRS = tenantOf('b')
const component = (name: string) => ({ kind: 'system', component: name })
const acting = (actor: string, tenant: unknown, owner: string, work: string) => ({
  kind: 'acting-for-tenant',
  actor: component(actor),
  tenant,
  work: { owner, work },
})
const work = (tenant: unknown, actor = 'sessionWorkPrincipals') =>
  acting(actor, tenant, 'session', 'session-1')
const login = (tenant: unknown) => acting('server-entry', tenant, 'identity-login', 'login-1')

const verified = (principal: unknown) =>
  whoAsks({ verify: async () => ({ kind: 'verified', principal }) } as never, {}, OURS)

describe('who a subject is to a tenant', () => {
  it('is a session of it, a person of it or a component of the system', async () => {
    expect(await verified(work(OURS))).toEqual({ kind: 'session', session: 'session-1' })
    expect(await verified(login(OURS))).toEqual({ kind: 'person' })
    expect(await verified(component('goal'))).toEqual({ kind: 'system', component: 'goal' })
  })

  it('is nobody when it is of another tenant, not issued for the work of a session, or refused', async () => {
    const nobody = { kind: 'nobody' }
    expect(await verified(work(THEIRS))).toEqual(nobody)
    expect(await verified(login(THEIRS))).toEqual(nobody)
    expect(await verified(work(OURS, 'another'))).toEqual(nobody)
    expect(await verified('a word')).toEqual(nobody)
    // Whoever a refused subject says it is, it is taken for nobody.
    for (const principal of [work(OURS), login(OURS), component('goal')]) {
      const refusing = { verify: async () => ({ kind: 'rejected', principal }) } as never
      expect(await whoAsks(refusing, {}, OURS)).toEqual(nobody)
    }
  })

  it('is not known, rather than nobody, while there is no verifier, it is away or it throws', async () => {
    const away = { kind: 'unavailable' }
    expect(await whoAsks(undefined, {}, OURS)).toEqual(away)
    expect(await whoAsks({ verify: async () => away } as never, {}, OURS)).toEqual(away)
    const throwing = {
      verify: () => {
        throw new Error('gone')
      },
    }
    expect(await whoAsks(throwing as never, {}, OURS)).toEqual(away)
  })
})
