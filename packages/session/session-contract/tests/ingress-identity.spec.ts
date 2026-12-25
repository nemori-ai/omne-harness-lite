import { describe, expect, it } from 'vitest'
import {
  INGRESS_FAMILIES,
  deriveIngressOperation,
  ingressOperations,
  withdrawalOf,
} from '@omne-harness/session-contract'

describe('deriveIngressOperation', () => {
  it('does not collide when field values contain separators, quotes or newlines', () => {
    const family = INGRESS_FAMILIES.control
    const ids = [
      deriveIngressOperation(family, ['l', 'a', 'b:c', 'x']),
      deriveIngressOperation(family, ['l', 'a:b', 'c', 'x']),
      deriveIngressOperation(family, ['l', 'a', 'b', 'c:x']),
      deriveIngressOperation(family, ['l', 'a"', 'b', 'x']),
      deriveIngressOperation(family, ['l', 'a', '"b', 'x']),
      deriveIngressOperation(family, ['l', 'a\n', 'b', 'x']),
      deriveIngressOperation(family, ['l', 'a', '\nb', 'x']),
      deriveIngressOperation(family, ['l,a', 'b', 'x']),
    ]
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('keeps the six families disjoint for the same fields', () => {
    const fields = ['login', 'tenant', 'session', 'id']
    const ids = Object.values(INGRESS_FAMILIES).map(family =>
      deriveIngressOperation(family, fields),
    )
    expect(new Set(ids).size).toBe(6)
  })

  it('is stable and fixed to the six family texts', () => {
    const a = deriveIngressOperation(INGRESS_FAMILIES.control, ['l', 't', 's', 'c'])
    expect(a).toBe(deriveIngressOperation(INGRESS_FAMILIES.control, ['l', 't', 's', 'c']))
    expect(INGRESS_FAMILIES).toEqual({
      control: 'session-public/1-control',
      accept: 'session-public/1-accept',
      create: 'session-public/1-create',
      mode: 'session-public/1-mode',
      withdraw: 'session-public/1-withdraw',
      takeBack: 'session-public/1-take-back',
    })
    expect(a.startsWith('sop_')).toBe(true)
  })
})

// The message and command operations an input sent through the entry took before these
// derivations moved into the contract: the accept family over the tenant text, the session and
// the accept id, and over `command:` and the accept id. The values were computed at the starting
// commit e2016fc9d1 with the entry's own derivation, so the move changes no stored identity.
const TENANT_TEXT =
  '{"organization":"org_abcdefghjkmnpqrstvwxyz2345","account":"acc_abcdefghjkmnpqrstvwxyz2345"}'
const SESSION = 'f'.repeat(64)
const BEFORE_THE_MOVE: Readonly<Record<string, Readonly<{ message: string; command: string }>>> = {
  'create-1': {
    message: 'sop_3138eadbc355565ef04c09fb416ac100fee05b85e46b0988165a5fc2e772fe99',
    command: 'sop_216f1010e40eb5301099e6bf5c2a01bc0dac4032abfd95a01c129a9ae9ed79c1',
  },
  '': {
    message: 'sop_a1aa4fab8be7f0733d9d9c90b000cfb3b1338c45e2b82106d05b43619bc4ae2b',
    command: 'sop_2b2d3bf52a3a6e3da48bd59f3014a0d079ae362569543c028b0e7262d716152f',
  },
  ['x'.repeat(200)]: {
    message: 'sop_67946fbe3f16a86693b267bf74ef52540405105a727d3953210d366b47aad41e',
    command: 'sop_0f1522bbc4adf6764f625d864b2a994105ad656ec3a86d4bfb4d41188ed64398',
  },
  雪: {
    message: 'sop_24967335e7106575bb25dc092ada64c8d597688082e77a8279ce10ef6669a412',
    command: 'sop_45210416c0f9eb934ae7e4638cb206d2a1570d8cfd7bec63dcf652930222f439',
  },
}

describe('ingressOperations', () => {
  it.each(Object.keys(BEFORE_THE_MOVE))(
    'derives the message and command operations byte for byte as before, for the accept id %j',
    acceptId => {
      const derived = ingressOperations(TENANT_TEXT, SESSION, acceptId)
      expect(derived.message).toBe(BEFORE_THE_MOVE[acceptId]!.message)
      expect(derived.command).toBe(BEFORE_THE_MOVE[acceptId]!.command)
    },
  )

  it('derives the withdrawal from the message operation alone, apart from the other two', () => {
    const derived = ingressOperations(TENANT_TEXT, SESSION, 'create-1')
    expect(derived.withdrawal).toBe(withdrawalOf(derived.message))
    expect(new Set([derived.message, derived.command, derived.withdrawal]).size).toBe(3)
    expect(ingressOperations(TENANT_TEXT, SESSION, 'create-1')).toEqual(derived)
    expect(ingressOperations(TENANT_TEXT, SESSION, 'create-2').withdrawal).not.toBe(
      derived.withdrawal,
    )
  })
})
