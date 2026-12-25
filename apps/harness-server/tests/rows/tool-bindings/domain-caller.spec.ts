import { describe, expect, it } from 'vitest'
import type { PrincipalVerifier } from '@omne-harness/identity'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { WorkPort } from '@omne-harness/session-contract'
import { SESSION_WORK_OWNER } from '../../../src/rows/authorization/principals.ts'
import { domainCallerOf, workCallerOf } from '../../../src/rows/tool-bindings/domain-caller.ts'
import { SESSION_WORK_COMPONENT } from '../../../src/rows/tool-runtime/session-work.ts'

const tenantOf = (account: string): TenantId => {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${account.repeat(26)}` }),
  )
  if (!parsed.ok) throw new Error('fixture tenant')
  return parsed.value
}
const A = tenantOf('1')
const B = tenantOf('2')
const work = (
  tenant: TenantId,
  owner = SESSION_WORK_OWNER,
  component = SESSION_WORK_COMPONENT,
  session = 'session-1',
) => ({
  kind: 'acting-for-tenant',
  actor: { kind: 'system', component },
  tenant,
  work: { owner, work: session },
})
const verifier = (
  answer: Awaited<ReturnType<PrincipalVerifier['verify']>> | Error,
): PrincipalVerifier =>
  ({
    async verify() {
      if (answer instanceof Error) throw answer
      return answer
    },
  }) as unknown as PrincipalVerifier

describe('domainCallerOf: who a domain tool call acts for', () => {
  it('names the call tenant and account as owner, and the session agent as actor', async () => {
    const caller = await domainCallerOf(
      verifier({ kind: 'verified', principal: work(A) } as never),
      work(A),
      A,
    )
    expect(caller).toMatchObject({
      tenantId: tenantCodec.encode(A).ok ? (tenantCodec.encode(A) as { value: string }).value : '',
      ownerId: `acc_${'1'.repeat(26)}`,
      session: 'session-1',
    })
    expect(caller?.principalRef).toMatch(/^principal\/1\//)
    expect(caller?.actorRef).toBe(caller?.principalRef)
  })

  it.each([
    ['no verifier', undefined],
    ['a verifier that throws', verifier(new Error('down'))],
    ['an unverified principal', verifier({ kind: 'rejected' } as never)],
    [
      'a work principal of another tenant',
      verifier({ kind: 'verified', principal: work(B) } as never),
    ],
    [
      'a login principal',
      verifier({ kind: 'verified', principal: work(A, 'identity-login') } as never),
    ],
    [
      'another component',
      verifier({ kind: 'verified', principal: work(A, SESSION_WORK_OWNER, 'other') } as never),
    ],
  ])('answers nothing for %s', async (_, given) => {
    expect(await domainCallerOf(given, work(A), A)).toBeUndefined()
  })
})

describe('workCallerOf: the same agent in every session of one work', () => {
  const next = work(A, SESSION_WORK_OWNER, SESSION_WORK_COMPONENT, 'session-2')
  type Line = Awaited<ReturnType<WorkPort['lineOf']>>
  const lines = (answer: Line | Error): Pick<WorkPort, 'lineOf'> => ({
    async lineOf() {
      if (answer instanceof Error) throw answer
      return answer
    },
  })
  const line = { kind: 'line', line: 'session-1' } as never as Line
  const verified = (principal: unknown) => verifier({ kind: 'verified', principal } as never)

  it('names the session that goes on with a work as the first session of it is named', async () => {
    const first = await domainCallerOf(verified(work(A)), work(A), A)
    expect(await workCallerOf(verified(next), lines(line), next, A)).toEqual(first)
    expect(await workCallerOf(verified(work(A)), lines(line), work(A), A)).toEqual(first)
    expect((await domainCallerOf(verified(next), next, A))?.actorRef).not.toBe(first?.actorRef)
  })

  it.each([
    ['there is no such session', lines({ kind: 'none' })],
    ['the line cannot be read now', lines({ kind: 'unavailable' })],
    ['the read fails', lines(new Error('down'))],
  ])('answers nothing when %s: the work is not guessed from the session', async (_, given) => {
    expect(await workCallerOf(verified(next), given, next, A)).toBeUndefined()
  })
})
