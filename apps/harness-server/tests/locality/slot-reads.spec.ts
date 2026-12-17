import { inProcessPrincipalAuthority, type PrincipalAuthority } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import { packVerifiedPrincipal } from '../../src/locality/principal-wire.ts'
import {
  createSlotReads,
  type Here,
  type Locality,
  type SlotAccess,
  type UnitRef,
} from '../../src/locality/index.ts'

const TENANT = (() => {
  const parsed = tenantCodec.parse(
    JSON.stringify({
      organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
      account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
    }),
  )
  if (!parsed.ok) throw new Error('bad tenant fixture')
  return parsed.value
})()

type Bus = Map<string, Here<unknown, unknown>>

/** Two worker processes of one daemon: asks between them cross as JSON, as over the unit port. */
function processOf(bus: Bus, self: string): Locality {
  return {
    slots: () => ['worker-1', 'worker-2'],
    selfSlot: () => self,
    body<A, R>(topic: string, of: (asking: A) => UnitRef, here: Here<A, R>) {
      bus.set(`${topic}@${self}`, here as Here<unknown, unknown>)
      return {
        async ask(asking: A) {
          const unit = of(asking)
          const slot = unit.kind === 'slot' ? unit.slot : self
          const there = bus.get(`${topic}@${slot}`)
          if (there === undefined) return { kind: 'unavailable', diagnostic: 'unit_holder_down' }
          try {
            const raw = JSON.parse(JSON.stringify(here.packAsking?.(asking) ?? asking))
            const given = there.unpackAsking?.(raw) ?? raw
            const answer = JSON.parse(JSON.stringify(await there.answer(given)))
            const read = here.read(answer)
            return read === undefined
              ? { kind: 'unknown', diagnostic: 'unreadable' }
              : { kind: 'answered', answer: read }
          } catch (error) {
            return { kind: 'unknown', diagnostic: (error as Error).message }
          }
        },
        withdraw: () => void bus.delete(`${topic}@${self}`),
      }
    },
  } as unknown as Locality
}

function actingFor(authority: PrincipalAuthority) {
  const actor = authority.issuer.issueSystem({ component: 'usage' })
  if (!('ok' in actor)) throw new Error('actor')
  const acting = authority.issuer.issueActingForTenant({
    actor: actor.ok,
    tenant: TENANT,
    work: { owner: 'member', work: 'login-1' },
  })
  if (!('ok' in acting)) throw new Error('acting')
  return acting.ok
}

function workers(given: {
  askerVerifier: () => PrincipalAuthority['verifier'] | undefined
  answererIssuer: () => PrincipalAuthority['issuer'] | undefined
  answerer: PrincipalAuthority
}) {
  const bus: Bus = new Map()
  const seen: unknown[] = []
  const ops = {
    who: async (input: SlotAccess) => {
      const checked = await given.answerer.verifier.verify(input.principal)
      seen.push(checked)
      return { ok: input['call'] }
    },
  }
  const asker = createSlotReads({
    locality: processOf(bus, 'worker-1'),
    topic: 't',
    verifier: given.askerVerifier,
    issuer: () => undefined,
    ops,
  })
  createSlotReads({
    locality: processOf(bus, 'worker-2'),
    topic: 't',
    verifier: () => undefined,
    issuer: given.answererIssuer,
    ops,
  })
  return { asker, seen, bus }
}

describe('a read of another slot carries who reads, re-signed on the side that answers', () => {
  it('the slot that answers reads under a principal of its own process with the same actor, tenant and work', async () => {
    const here = inProcessPrincipalAuthority()
    const there = inProcessPrincipalAuthority()
    const { asker, seen } = workers({
      askerVerifier: () => here.verifier,
      answererIssuer: () => there.issuer,
      answerer: there,
    })
    const read = await asker.ask('worker-2', 'who', {
      principal: actingFor(here),
      tenant: TENANT,
      call: 'c1',
    })
    expect(read).toEqual({ kind: 'answered', answer: { ok: 'c1' } })
    expect(seen).toMatchObject([
      {
        kind: 'verified',
        principal: {
          kind: 'acting-for-tenant',
          actor: { kind: 'system', component: 'usage' },
          tenant: TENANT,
          work: { owner: 'member', work: 'login-1' },
        },
      },
    ])
  })

  it('takes the verifier at each read, so one that arrives after the reads were made is used', async () => {
    const here = inProcessPrincipalAuthority()
    const there = inProcessPrincipalAuthority()
    let verifier: PrincipalAuthority['verifier'] | undefined
    const { asker } = workers({
      askerVerifier: () => verifier,
      answererIssuer: () => there.issuer,
      answerer: there,
    })
    const input = { principal: actingFor(here), tenant: TENANT, call: 'c2' }
    expect(await asker.ask('worker-2', 'who', input)).toEqual({
      kind: 'unavailable',
      diagnostic: 'principal_verifier_unavailable',
    })
    verifier = here.verifier
    expect(await asker.ask('worker-2', 'who', input)).toEqual({
      kind: 'answered',
      answer: { ok: 'c2' },
    })
  })

  it('does not ask with a principal this process never issued, and does not read there without an issuer', async () => {
    const here = inProcessPrincipalAuthority()
    const there = inProcessPrincipalAuthority()
    const rejected = workers({
      askerVerifier: () => here.verifier,
      answererIssuer: () => there.issuer,
      answerer: there,
    })
    expect(
      await rejected.asker.ask('worker-2', 'who', {
        principal: actingFor(there),
        tenant: TENANT,
      }),
    ).toEqual({ kind: 'unavailable', diagnostic: 'principal_rejected' })
    const unissued = workers({
      askerVerifier: () => here.verifier,
      answererIssuer: () => undefined,
      answerer: there,
    })
    const read = await unissued.asker.ask('worker-2', 'who', {
      principal: actingFor(here),
      tenant: TENANT,
    })
    expect(read).toMatchObject({ kind: 'unknown' })
    expect(unissued.seen).toEqual([])
  })

  it('reads its own slot here, as it came, without packing who reads', async () => {
    const here = inProcessPrincipalAuthority()
    const { asker, seen } = workers({
      askerVerifier: () => undefined,
      answererIssuer: () => undefined,
      answerer: here,
    })
    const principal = actingFor(here)
    expect(await asker.ask('worker-1', 'who', { principal, tenant: TENANT, call: 'c3' })).toEqual({
      kind: 'answered',
      answer: { ok: 'c3' },
    })
    expect(seen).toEqual([{ kind: 'verified', principal }])
  })
})

describe('what crosses to the slot that answers', () => {
  const tenantText = (() => {
    const text = tenantCodec.encode(TENANT)
    if (!text.ok) throw new Error('tenant text')
    return text.value
  })()

  async function answering() {
    const here = inProcessPrincipalAuthority()
    const there = inProcessPrincipalAuthority()
    const made = workers({
      askerVerifier: () => here.verifier,
      answererIssuer: () => there.issuer,
      answerer: there,
    })
    const side = made.bus.get('t@worker-2')
    if (side?.unpackAsking === undefined) throw new Error('the answering side is not there')
    const principal = await packVerifiedPrincipal(here.verifier, actingFor(here))
    const good = {
      unit: { kind: 'slot', slot: 'worker-2' },
      op: 'who',
      tenant: tenantText,
      principal,
      rest: { call: 'c1' },
    }
    return { ...made, side, unpack: side.unpackAsking, good }
  }

  it('is read only when its unit, call, tenant, principal and arguments each have their shape', async () => {
    const { unpack, good } = await answering()
    expect(unpack(good)).toEqual(good)
    const session = { ...good, unit: { kind: 'session', tenant: tenantText, session: 's1' } }
    expect(unpack(session)).toEqual(session)
    const tenant = { ...good, unit: { kind: 'tenant', tenant: tenantText } }
    expect(unpack(tenant)).toEqual(tenant)
    const broken: unknown[] = [
      null,
      'who',
      { ...good, unit: undefined },
      { ...good, unit: { kind: 'slot', slot: '' } },
      { ...good, unit: { kind: 'slot' } },
      { ...good, unit: { kind: 'session', tenant: tenantText } },
      { ...good, unit: { kind: 'session', session: 's1' } },
      { ...good, unit: { kind: 'tenant' } },
      { ...good, op: 7 },
      { ...good, tenant: null },
      { ...good, principal: { kind: 'system' } },
      { ...good, rest: 'c1' },
      { ...good, rest: null },
    ]
    expect(broken.map(raw => unpack(raw))).toEqual(broken.map(() => undefined))
  })

  it('names a call the answering side offers and a tenant it can read, or reads nothing', async () => {
    const { side, unpack, good, seen } = await answering()
    const asking = (raw: unknown) => side.answer(unpack(raw) as never)
    await expect(asking({ ...good, op: 'nothing' })).rejects.toThrow('no call named nothing')
    await expect(asking({ ...good, op: 'toString' })).rejects.toThrow('no call named toString')
    await expect(asking({ ...good, tenant: 'not-a-tenant' })).rejects.toThrow(
      'tenant is not a tenant',
    )
    expect(seen).toEqual([])
    await expect(asking(good)).resolves.toEqual({ ok: 'c1' })
  })

  it('is not sent when the tenant cannot be written', async () => {
    const here = inProcessPrincipalAuthority()
    const { asker, seen } = workers({
      askerVerifier: () => here.verifier,
      answererIssuer: () => here.issuer,
      answerer: here,
    })
    expect(
      await asker.ask('worker-2', 'who', {
        principal: actingFor(here),
        tenant: 'not-a-tenant' as never,
      }),
    ).toEqual({ kind: 'unavailable', diagnostic: 'tenant_unencodable' })
    expect(seen).toEqual([])
  })
})

describe('a read of the slot this process holds', () => {
  it('answers unknown with what it threw, never a value', async () => {
    const bus: Bus = new Map()
    const reads = createSlotReads({
      locality: processOf(bus, 'worker-1'),
      topic: 't',
      verifier: () => undefined,
      issuer: () => undefined,
      ops: {
        who: async () => {
          throw new Error('the domain is away')
        },
      },
    })
    expect(reads.slots()).toEqual(['worker-1', 'worker-2'])
    expect(reads.self()).toBe('worker-1')
    expect(await reads.ask('worker-1', 'who', { principal: null, tenant: TENANT })).toEqual({
      kind: 'unknown',
      diagnostic: 'the domain is away',
    })
  })

  it('is every read when this process holds no slot', async () => {
    const bus: Bus = new Map()
    const reads = createSlotReads({
      locality: processOf(bus, undefined as never),
      topic: 't',
      verifier: () => undefined,
      issuer: () => undefined,
      ops: { who: async (input: SlotAccess) => ({ ok: input['call'] }) },
    })
    expect(
      await reads.ask('worker-2', 'who', { principal: null, tenant: TENANT, call: 'c9' }),
    ).toEqual({ kind: 'answered', answer: { ok: 'c9' } })
    reads.withdraw()
    expect(bus.size).toBe(0)
  })
})
