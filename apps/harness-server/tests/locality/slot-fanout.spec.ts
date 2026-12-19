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
    const result = await findAcrossSlots(
      ['worker-1', 'worker-2', 'worker-3'],
      'worker-2',
      async slot => {
        asked.push(slot)
        return slot === 'worker-2' ? { kind: 'answered', answer: 'local-hit' } : { kind: 'absent' }
      },
    )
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
      stand: async () => ({
        kind: 'opened' as const,
        epoch: 1,
        committed: { generation: 1, seq: 0 },
        lastByOthers: 0,
      }),
      tenants: async () => [],
      notices: { subscribe: () => () => undefined },
      peers: () => peers,
      slots: () => ['worker-1', 'worker-2'],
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
    if (
      verifiedOnPeer.kind === 'verified' &&
      verifiedOnPeer.principal.kind === 'acting-for-tenant'
    ) {
      expect(verifiedOnPeer.principal.work).toEqual({ owner: 'session', work: 'sess-42' })
      expect(tenantCodec.encode(verifiedOnPeer.principal.tenant)).toEqual({
        ok: true,
        value: TENANT_TEXT,
      })
    }
  })
})

describe('fan-out over every placement of slots, against the rule written out (W3-2)', () => {
  const UNIVERSE = ['w1', 'w2', 'w3'] as const
  const KINDS = ['answered', 'absent', 'unavailable', 'unknown'] as const
  type Reply = Asked<string>

  const random = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }

  function draw(next: () => number) {
    const pool = [...UNIVERSE]
    const slots: string[] = []
    const count = Math.floor(next() * 4)
    for (let i = 0; i < count; i += 1)
      slots.push(pool.splice(Math.floor(next() * pool.length), 1)[0]!)
    const selves = [undefined, ...UNIVERSE]
    const self = selves[Math.floor(next() * selves.length)]
    const replies = new Map<string, Reply>(
      UNIVERSE.map(slot => {
        const kind = KINDS[Math.floor(next() * KINDS.length)]!
        const reply: Reply =
          kind === 'answered'
            ? { kind, answer: slot }
            : kind === 'absent'
              ? { kind }
              : { kind, diagnostic: slot }
        return [slot, reply]
      }),
    )
    return { slots, self, replies }
  }

  const targetsOf = (slots: readonly string[], self: string | undefined) =>
    slots.length > 0 ? slots : self === undefined ? [] : [self]

  function findRule(
    slots: readonly string[],
    self: string | undefined,
    replies: Map<string, Reply>,
  ) {
    const targets = targetsOf(slots, self)
    const own = self !== undefined && targets.includes(self) ? replies.get(self)! : undefined
    if (own?.kind === 'answered') return { answer: own, asked: [self] }
    const order = own === undefined ? targets : [self!, ...targets.filter(slot => slot !== self)]
    const said = order.map(slot => replies.get(slot)!)
    const answer = said.find(reply => reply.kind === 'answered') ??
      said.find(reply => reply.kind === 'unavailable') ??
      said.find(reply => reply.kind === 'unknown') ?? { kind: 'absent' }
    return { answer, asked: order }
  }

  function collectRule(
    slots: readonly string[],
    self: string | undefined,
    replies: Map<string, Reply>,
  ) {
    const targets = targetsOf(slots, self)
    const said = targets.map(slot => replies.get(slot)!)
    const lost = said.find(reply => reply.kind === 'unavailable' || reply.kind === 'unknown')
    const answer: Asked<readonly string[]> =
      lost !== undefined
        ? (lost as Asked<readonly string[]>)
        : {
            kind: 'answered',
            answer: said.flatMap(reply => (reply.kind === 'answered' ? [reply.answer] : [])),
          }
    return { answer, asked: targets }
  }

  it('answers as the rule does, and asks each slot it asks once, for 600 drawn placements', async () => {
    const next = random(0x2333)
    const seen = new Set<string>()
    for (let round = 0; round < 600; round += 1) {
      const { slots, self, replies } = draw(next)
      seen.add(JSON.stringify([slots, self ?? null, [...replies]]))
      const found: string[] = []
      const collected: string[] = []
      const ask = (log: string[]) => async (slot: string) => {
        log.push(slot)
        return replies.get(slot) ?? { kind: 'unknown', diagnostic: 'asked a slot that is not one' }
      }
      const findWant = findRule(slots, self, replies)
      expect({
        answer: await findAcrossSlots(slots, self, ask(found)),
        asked: [...found].sort(),
      }).toEqual({
        answer: findWant.answer,
        asked: [...findWant.asked].sort(),
      })
      const collectWant = collectRule(slots, self, replies)
      expect({
        answer: await collectAcrossSlots(slots, self, ask(collected)),
        asked: [...collected].sort(),
      }).toEqual({ answer: collectWant.answer, asked: [...collectWant.asked].sort() })
    }
    console.log(`fan-out property: ${String(seen.size)} distinct placements of 600 drawn`)
    expect(seen.size).toBeGreaterThan(300)
  })
})
