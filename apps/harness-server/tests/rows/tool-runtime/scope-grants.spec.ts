import { describe, expect, it } from 'vitest'
import type { ConsumerRef } from '@omne-harness/tool-contract'
import { accountTextOf, PERSON_CALL_CONSUMER } from '../../../src/rows/tool-runtime/person-call.ts'
import { runScopeGrants, runToolScope } from '../../../src/rows/tool-runtime/scope.ts'
import { fixtureTenant } from '../../entry/support.ts'

const A = fixtureTenant('a')
const B = fixtureTenant('b')
const person = (work: string) =>
  ({ ...PERSON_CALL_CONSUMER, work, position: 'p-1' }) as unknown as ConsumerRef

describe('the concurrency scope a person call is granted (806)', () => {
  it('is keyed by the person of the account, granted in its own tenant only', async () => {
    const consumer = person(accountTextOf(A)!)
    const scope = runToolScope(A, consumer)
    const verifier = runScopeGrants().get(scope.grant.owner)!
    const forged = { ...scope, key: JSON.stringify([PERSON_CALL_CONSUMER.owner, 'someone']) }
    expect({
      key: scope.key,
      own: await verifier.verifyGrant({ tenant: A, scope } as never),
      otherTenant: await verifier.verifyGrant({ tenant: B, scope } as never),
      otherKey: await verifier.verifyGrant({ tenant: A, scope: forged } as never),
    }).toEqual({
      key: JSON.stringify([PERSON_CALL_CONSUMER.owner, accountTextOf(A)]),
      own: { kind: 'granted' },
      otherTenant: { kind: 'refused', reason: 'scope-not-granted' },
      otherKey: { kind: 'refused', reason: 'scope-not-granted' },
    })
  })
})
