import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import {
  ABSENT,
  collectAcrossSlots,
  createLocality,
  findAcrossSlots,
  packVerifiedPrincipal,
  unpackVerifiedPrincipal,
  type Asked,
  type BodyPeers,
} from '../../src/locality/index.ts'

const TENANT_TEXT = JSON.stringify({
  organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
  account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
})
const TENANT = (() => {
  const parsed = tenantCodec.parse(TENANT_TEXT)
  if (!parsed.ok) throw new Error('bad tenant fixture')
  return parsed.value
})()

describe('slot fan-out totalization (W3-2 NoWrongDefinite)', () => {
  it('findAcrossSlots returns answered from selfSlot without asking remote slots', async () => {
    const asked: string[] = []
    const result = await findAcrossSlots(['worker-1', 'worker-2', 'worker-3'], 'worker-2', async slot => {
      asked.push(slot)
      return slot === 'worker-2' ? { kind: 'answered', answer: 'local-hit' } : { kind: 'absent' }
    })
    expect(result).toEqual({ kind: 'answered', answer: 'local-hit' })
    expect(asked).toEqual(['worker-2'])
  })

  it('findAcrossSlots returns answered when found on a remote slot even if another slot is unavailable', async () => {
    const table: Record<string, Asked<string>> = {
      'worker-1': { kind: 'absent' },
      'worker-2': { kind: 'unavailable', diagnostic: 'unit_holder_down' },
      'worker-3': { kind: 'answered', answer: 'found-on-3' },
    }
    const result = await findAcrossSlots(
      ['worker-1', 'worker-2', 'worker-3'],
      'worker-1',
      async slot => table[slot] ?? { kind: 'absent' },
    )
    expect(result).toEqual({ kind: 'answered', answer: 'found-on-3' })
  })

  it('findAcrossSlots returns absent ONLY when every slot definitively answers absent', async () => {
    const result = await findAcrossSlots(
      ['worker-1', 'worker-2', 'worker-3'],
      'worker-1',
      async () => ({ kind: 'absent' }),
    )
    expect(result).toEqual({ kind: 'absent' })
  })

  it('findAcrossSlots never collapses unavailable or unknown into absent when no slot found the item', async () => {
    const withUnavailable = await findAcrossSlots(
      ['worker-1', 'worker-2'],
      'worker-1',
      async slot =>
        slot === 'worker-1'
          ? { kind: 'absent' }
          : { kind: 'unavailable', diagnostic: 'unit_holder_down' },
    )
    expect(withUnavailable).toEqual({ kind: 'unavailable', diagnostic: 'unit_holder_down' })

    const withUnknown = await findAcrossSlots(['worker-1', 'worker-2'], 'worker-1', async slot =>
      slot === 'worker-1'
        ? { kind: 'absent' }
        : { kind: 'unknown', diagnostic: 'unit_holder_unreachable' },
    )
    expect(withUnknown).toEqual({ kind: 'unknown', diagnostic: 'unit_holder_unreachable' })
  })

  it('collectAcrossSlots gathers answered slots, skips absent slots, and propagates unavailable or unknown', async () => {
    const ok = await collectAcrossSlots(
      ['worker-1', 'worker-2', 'worker-3'],
      'worker-1',
      async slot => {
        if (slot === 'worker-2') return { kind: 'absent' }
        return { kind: 'answered', answer: `from-${slot}` }
      },
    )
    expect(ok).toEqual({ kind: 'answered', answer: ['from-worker-1', 'from-worker-3'] })

    const peerUnresponsive = await collectAcrossSlots(
      ['worker-1', 'worker-2'],
      'worker-1',
      async slot =>
        slot === 'worker-1'
          ? { kind: 'answered', answer: 'from-worker-1' }
          : { kind: 'unknown', diagnostic: 'unit_holder_unreachable' },
    )
    expect(peerUnresponsive).toEqual({ kind: 'unknown', diagnostic: 'unit_holder_unreachable' })
  })

  it('createBody on a slot unit reports unknown when a remote slot does not answer', async () => {
    const peers: BodyPeers = {
      self: 'worker-1',
      holderOf: async () => null,
      answer: () => () => undefined,
      ask: async () => ({ kind: 'unknown', diagnostic: 'unit_holder_unreachable' }),
    }
    const locality = createLocality({
      jobs: { contribute: () => () => undefined },
      unit: async () => false,
      system: async () => false,
      stand: undefined,
      tenants: async () => [],
      notices: undefined,
      peers: () => peers,
      slots: ['worker-1', 'worker-2'],
      after: () => () => undefined,
    })
    const slotBody = locality.body<{ slot: string }, string>(
      'test.slot.body',
      ({ slot }) => ({ kind: 'slot', slot }),
      {
        answer: async ({ slot }) => (slot === 'worker-1' ? ABSENT : 'never'),
        read: value => (typeof value === 'string' ? value : undefined),
        drop: () => undefined,
      },
    )
    const found = await findAcrossSlots(locality.slots(), locality.selfSlot(), slot =>
      slotBody.ask({ slot }),
    )
    expect(found).toEqual({ kind: 'unknown', diagnostic: 'unit_holder_unreachable' })
    locality.close()
  })
})

describe('verified principal wire forwarding', () => {
  it('packs only verified principals and re-issues an equivalent principal on the peer authority', async () => {
    const sender = inProcessPrincipalAuthority()
    const receiver = inProcessPrincipalAuthority()
    const actor = sender.issuer.issueSystem({ component: 'sessionWorkPrincipals' })
    if ('failure' in actor) throw new Error('issueSystem failed')
    const acting = sender.issuer.issueActingForTenant({
      actor: actor.ok,
      tenant: TENANT,
      work: { owner: 'session', work: 'sess-42' },
    })
    if ('failure' in acting) throw new Error('issueActingForTenant failed')

    const packed = await packVerifiedPrincipal(sender.verifier, acting.ok)
    expect(packed).toEqual({
      kind: 'acting-for-tenant',
      component: 'sessionWorkPrincipals',
      tenant: TENANT_TEXT,
      owner: 'session',
      work: 'sess-42',
    })

    const forged = await packVerifiedPrincipal(sender.verifier, {
      kind: 'acting-for-tenant',
      tenant: TENANT,
    })
    expect(forged).toBe('denied')

    const reissued = unpackVerifiedPrincipal(receiver.issuer, packed)
    const verifiedOnPeer = await receiver.verifier.verify(reissued)
    expect(verifiedOnPeer.kind).toBe('verified')
    if (verifiedOnPeer.kind === 'verified' && verifiedOnPeer.principal.kind === 'acting-for-tenant') {
      expect(verifiedOnPeer.principal.work).toEqual({ owner: 'session', work: 'sess-42' })
      expect(tenantCodec.encode(verifiedOnPeer.principal.tenant)).toEqual({
        ok: true,
        value: TENANT_TEXT,
      })
    }
  })
})
