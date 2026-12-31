import { tenantCodec } from '@omne-harness/legal-identity'
import { expect, it } from 'vitest'
import { longRunEntrance } from '../src/access.ts'

const text = JSON.stringify({
  organization: `org_${'a'.repeat(26)}`,
  account: `acc_${'1'.repeat(26)}`,
})
const read = tenantCodec.parse(text)
if (!read.ok) throw new Error('no tenant')
const tenant = read.value

it('a member comes in for the tenant they name, as the principal issued to them', async () => {
  const asked: unknown[] = []
  const entrance = longRunEntrance((login, at) => {
    asked.push([login, at])
    return Promise.resolve({ outcome: 'issued', principal: 'member' } as never)
  })
  expect(await entrance.admit('login' as never, tenant)).toEqual({
    kind: 'admitted',
    subject: 'member',
  })
  expect(asked).toEqual([['login', text]])
})

it.each([
  ['denied', 'denied'],
  ['basis-unavailable', 'basis-unavailable'],
])('%s stays outside', async (outcome, kind) => {
  const entrance = longRunEntrance(() => Promise.resolve({ outcome } as never))
  expect(await entrance.admit('login' as never, tenant)).toEqual({ kind })
})
