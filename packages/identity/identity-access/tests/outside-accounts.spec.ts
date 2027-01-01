import { expect, it } from 'vitest'
import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import { createAccessIdentity } from '../src/access-identity.ts'
import { createIdentityOperations } from '../src/operations.ts'
import { fixture, signUp } from './support.ts'

const ABSENT = { outcome: 'basis-unavailable' }
const platform = 'slack/T1'

async function person() {
  const f = fixture()
  const alice = await signUp(f.operations, 'alice')
  const port = createAccessIdentity({
    operations: f.operations,
    issuer: f.authority.issuer,
    governance: f.governance,
  })
  const identified = await port.identifyLogin(alice.proof)
  if (identified.outcome !== 'identified') throw new Error(identified.outcome)
  const acting = async (login: LoginIdentity) => {
    const issued = await port.actFor(login, alice.tenantText)
    if (issued.outcome !== 'issued') throw new Error(issued.outcome)
    return { principal: issued.principal as Principal } as never
  }
  const of = (outside: typeof f.outside | undefined) =>
    createIdentityOperations({
      operations: () => f.operations,
      governance: () => f.governance,
      outside: () => outside,
    })
  return { f, alice, call: await acting(identified.login), of }
}

it('asks for a code, lists what was bound with it, and takes it off', async () => {
  const { f, alice, call, of } = await person()
  const h = of(f.outside)
  const begun = await h['begin-account-binding'](call, { platform })
  if (begun.outcome !== 'succeeded') throw new Error(begun.outcome)
  expect(Object.keys(begun.body).sort()).toEqual(['code', 'expiresAt'])
  const there = { platform, account: 'U1' }
  await f.outside.complete({ ...there, code: begun.body.code })
  expect(await f.outside.recognize(there)).toEqual({ kind: 'bound', tenant: alice.tenant })
  expect(await h['list-bound-accounts'](call, {})).toMatchObject({
    outcome: 'succeeded',
    body: { accounts: [there] },
  })
  expect(await h['remove-account-binding'](call, { platform })).toEqual({
    outcome: 'succeeded',
    body: {},
  })
  expect(await h['remove-account-binding'](call, { platform })).toEqual({
    outcome: 'no-change',
    body: {},
  })
  expect(await h['begin-account-binding'](call, { platform: '' })).toEqual({ outcome: 'denied' })
})

it('answers that the basis is unavailable while nobody keeps what is bound', async () => {
  const { call, of } = await person()
  const h = of(undefined)
  expect(await h['begin-account-binding'](call, { platform })).toEqual(ABSENT)
  expect(await h['list-bound-accounts'](call, {})).toEqual(ABSENT)
  expect(await h['remove-account-binding'](call, { platform })).toEqual(ABSENT)
})
