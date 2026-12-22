import { describe, expect, it } from 'vitest'
import type { CombinationRegistrationV2, RegisterResultV2 } from '../src/index.ts'
import { REGISTER_ASKS, registerKnown, registrationText } from '../src/register-known.ts'

const INPUT: CombinationRegistrationV2 = {
  scope: { kind: 'system' },
  transactionDomain: 'identity',
  combinationVersion: 'v1',
  manifestDigest: 'a'.repeat(64),
  participants: ['ledger'],
}
const REGISTERED: RegisterResultV2 = { kind: 'registered', registration: INPUT }
const REFUSED: RegisterResultV2 = {
  kind: 'rejected_before_accept',
  reason: 'registration_conflict',
  diagnostic: 'registration_conflict',
}
const unknown = (diagnostic: string | null): RegisterResultV2 => ({
  kind: 'unknown',
  key: { scope: INPUT.scope, transactionDomain: 'identity', combinationVersion: 'v1' },
  diagnostic,
})

function answering(...answers: RegisterResultV2[]) {
  const asked: CombinationRegistrationV2[] = []
  return {
    asked,
    storage: {
      registerCombination: async (input: CombinationRegistrationV2) => {
        asked.push(input)
        return answers[asked.length - 1] ?? unknown('no answer left')
      },
    },
  }
}

describe('registering until it is known', () => {
  it('asks again with the same content while the outcome is unknown, and answers what it then is', async () => {
    const late = answering(unknown('reply_wait_expired'), unknown('worker_exited'), REGISTERED)
    expect(await registerKnown(late.storage, INPUT)).toEqual(REGISTERED)
    expect(late.asked).toEqual([INPUT, INPUT, INPUT])
    const refused = answering(unknown('reply_wait_expired'), REFUSED)
    expect(await registerKnown(refused.storage, INPUT)).toEqual(REFUSED)
  })

  it('asks once for an outcome that is known', async () => {
    for (const known of [REGISTERED, REFUSED]) {
      const once = answering(known, REGISTERED)
      expect(await registerKnown(once.storage, INPUT)).toEqual(known)
      expect(once.asked).toHaveLength(1)
    }
  })

  it('gives the last unknown back after the last ask', async () => {
    const never = answering(unknown('a'), unknown('b'), unknown('c'), REGISTERED)
    expect(await registerKnown(never.storage, INPUT)).toEqual(unknown('c'))
    expect(never.asked).toHaveLength(REGISTER_ASKS)
  })

  it('stops at an unknown the caller says asking does not settle', async () => {
    const elsewhere = answering(unknown('epoch_not_current'), REGISTERED)
    const worth = (diagnostic: string) => diagnostic !== 'epoch_not_current'
    expect(await registerKnown(elsewhere.storage, INPUT, worth)).toEqual(
      unknown('epoch_not_current'),
    )
    expect(elsewhere.asked).toHaveLength(1)
  })

  it('says why with the words of the storage, and says them once', () => {
    expect(registrationText(REGISTERED)).toBe('registered')
    expect(registrationText(unknown('reply_wait_expired'))).toBe(
      'outcome unknown (reply_wait_expired)',
    )
    expect(registrationText(unknown(null))).toBe('outcome unknown')
    expect(registrationText(REFUSED)).toBe('rejected: registration_conflict')
    expect(registrationText({ ...REFUSED, diagnostic: 'v1 holds other rows' } as never)).toBe(
      'rejected: registration_conflict (v1 holds other rows)',
    )
  })
})
