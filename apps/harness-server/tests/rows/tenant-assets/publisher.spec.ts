import { standingPrincipalRef } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import { LOGIN_WORK_OWNER, SESSION_WORK_OWNER } from '../../../src/rows/authorization/principals.ts'
import { publisherOf } from '../../../src/rows/tenant-assets/publisher.ts'
import { SESSION_WORK_COMPONENT } from '../../../src/rows/tool-runtime/session-work.ts'

const parsed = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }),
)
if (!parsed.ok) throw new Error('fixture tenant')
const tenant = parsed.value
const acting = (owner: string, work: string) => ({
  kind: 'acting-for-tenant',
  actor: { kind: 'system', component: SESSION_WORK_COMPONENT },
  tenant,
  work: { owner, work },
})

describe('who publishes, as the assembly tells the assets (AS-32)', () => {
  it('a person by the login, an agent with its session by the session work, and nobody else', () => {
    const login = acting(LOGIN_WORK_OWNER, 'login-1')
    const session = acting(SESSION_WORK_OWNER, 'session-7')
    expect(publisherOf(login)).toEqual({
      kind: 'person',
      principal: standingPrincipalRef(login as never),
    })
    expect(publisherOf(session)).toEqual({
      kind: 'agent',
      principal: standingPrincipalRef(session as never),
      session: 'session-7',
    })
    const given = acting('identity-delegate', 'login-2/外部/agent')
    expect(publisherOf(given)).toEqual({
      kind: 'person',
      principal: standingPrincipalRef(given as never),
      through: '外部/agent',
    })
    expect(publisherOf({ kind: 'system', component: 'release' })).toEqual({ kind: 'unknown' })
    expect(publisherOf('nobody')).toEqual({ kind: 'unknown' })
  })
})
