import { inProcessPrincipalAuthority, type PrincipalAuthority } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import {
  ABSENT,
  createTenantCalls,
  type Asked,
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

type Holder = string | null | 'down' | 'ledger-away'
type Bus = Map<string, Here<unknown, unknown>>

/** Who holds the tenant: taking a free tenant holds it, as the tenant unit does; `letGo` runs before each ledger read. */
type World = {
  holder: Holder
  takes: boolean
  ledgerReads: number
  letGo?: () => void
}

/** A worker of a daemon whose body asks the ledger who holds a tenant, as `createBody` does. */
function workerOf(bus: Bus, self: string, world: World): Locality {
  return {
    async ownsTenant() {
      if (world.holder === null && world.takes) world.holder = self
      return world.holder === self
    },
    slots: () => ['worker-1', 'worker-2'],
    selfSlot: () => self,
    body<A, R>(topic: string, of: (asking: A) => UnitRef, here: Here<A, R>) {
      bus.set(`${topic}@${self}`, here as Here<unknown, unknown>)
      return {
        async ask(asking: A): Promise<Asked<R>> {
          const local = await here.answer(asking)
          if (local !== ABSENT) return { kind: 'answered', answer: local }
          if (of(asking).kind !== 'tenant') throw new Error('a tenant call names its tenant')
          world.letGo?.()
          world.ledgerReads += 1
          const owner = world.holder
          if (owner === 'ledger-away')
            return { kind: 'unavailable', diagnostic: 'unit_ledger_unavailable' }
          if (owner === 'down') return { kind: 'unavailable', diagnostic: 'unit_holder_down' }
          if (owner === null || owner === self) return { kind: 'absent' }
          const there = bus.get(`${topic}@${owner}`)
          if (there === undefined) return { kind: 'unknown', diagnostic: 'unit_holder_unreachable' }
          const raw = JSON.parse(JSON.stringify(here.packAsking?.(asking) ?? asking))
          const answer = await there.answer((there.unpackAsking?.(raw) ?? raw) as never)
          const read = here.read(JSON.parse(JSON.stringify(answer)))
          return read === undefined ? { kind: 'unknown' } : { kind: 'answered', answer: read }
        },
        withdraw: () => void bus.delete(`${topic}@${self}`),
      }
    },
  } as unknown as Locality
}

function actingFor(authority: PrincipalAuthority) {
  const actor = authority.issuer.issueSystem({ component: 'plugin-host' })
  if (!('ok' in actor)) throw new Error('actor')
  const acting = authority.issuer.issueActingForTenant({
    actor: actor.ok,
    tenant: TENANT,
    work: { owner: 'member', work: 'login-1' },
  })
  if (!('ok' in acting)) throw new Error('acting')
  return acting.ok
}

function daemon(holder: Holder, more: Partial<World> = {}) {
  const world: World = { holder, takes: true, ledgerReads: 0, ...more }
  const bus: Bus = new Map()
  const ran: Array<[string, unknown]> = []
  const process = (self: string) => {
    const authority = inProcessPrincipalAuthority()
    const calls = createTenantCalls({
      locality: workerOf(bus, self, world),
      topic: 'media.held',
      verifier: () => authority.verifier,
      issuer: () => authority.issuer,
      ops: {
        ensure: async (input: SlotAccess) => {
          const checked = await authority.verifier.verify(input.principal)
          ran.push([self, checked.kind])
          return { ok: { input: input['ref'], by: self } }
        },
      },
    })
    return { calls, authority }
  }
  return { one: process('worker-1'), two: process('worker-2'), ran, world }
}

describe('a call on tenant-wide work is made by the process that holds the tenant', () => {
  const call = (one: ReturnType<typeof daemon>['one']) =>
    one.calls.call('ensure', { principal: actingFor(one.authority), tenant: TENANT, ref: 'ses_1' })

  it('a tenant another worker holds is answered there, under a principal that process issued', async () => {
    const { one, ran } = daemon('worker-2')
    expect(await call(one)).toEqual({
      kind: 'answered',
      answer: { ok: { input: 'ses_1', by: 'worker-2' } },
    })
    expect(ran).toEqual([['worker-2', 'verified']])
  })

  it('a tenant this worker holds, or that nobody holds and it takes, is answered here without a ledger read', async () => {
    for (const holder of ['worker-1', null] as const) {
      const { one, ran, world } = daemon(holder)
      expect(await call(one)).toEqual({
        kind: 'answered',
        answer: { ok: { input: 'ses_1', by: 'worker-1' } },
      })
      expect([ran, world.holder, world.ledgerReads]).toEqual([
        [['worker-1', 'verified']],
        'worker-1',
        0,
      ])
    }
  })

  it('a holder that lets go before it is asked leaves the tenant to whoever takes it, never to two', async () => {
    const taken = daemon('worker-2')
    taken.world.letGo = () => void (taken.world.holder = null)
    expect(await call(taken.one)).toEqual({
      kind: 'answered',
      answer: { ok: { input: 'ses_1', by: 'worker-1' } },
    })
    expect([taken.ran, taken.world.holder]).toEqual([[['worker-1', 'verified']], 'worker-1'])
    const refused = daemon('worker-2', { takes: false })
    refused.world.letGo = () => void (refused.world.holder = null)
    expect(await call(refused.one)).toEqual({ kind: 'absent' })
    expect(refused.ran).toEqual([])
  })

  it('a holder that fell, a ledger that cannot say, or a holder that withdrew makes the call not answered, and nothing runs here', async () => {
    for (const [holder, diagnostic] of [
      ['down', 'unit_holder_down'],
      ['ledger-away', 'unit_ledger_unavailable'],
    ] as const) {
      const { one, ran } = daemon(holder)
      expect(await call(one)).toEqual({ kind: 'unavailable', diagnostic })
      expect(ran).toEqual([])
    }
    const { one, two, ran } = daemon('worker-2')
    two.calls.withdraw()
    expect(await call(one)).toEqual({ kind: 'unknown', diagnostic: 'unit_holder_unreachable' })
    expect(ran).toEqual([])
  })

  it('one process alone answers here without asking the ledger or checking the principal', async () => {
    const authority = inProcessPrincipalAuthority()
    const ran: string[] = []
    const calls = createTenantCalls({
      locality: {
        selfSlot: () => undefined,
        body: () => ({
          ask: () => Promise.reject(new Error('not asked')),
          withdraw: () => undefined,
        }),
      } as unknown as Locality,
      topic: 'media.held',
      verifier: () => undefined,
      issuer: () => undefined,
      ops: { ensure: async () => (ran.push('here'), { ok: 'here' }) },
    })
    const said = await calls.call('ensure', {
      principal: actingFor(authority),
      tenant: TENANT,
      ref: 'ses_1',
    })
    expect([said, ran]).toEqual([{ kind: 'answered', answer: { ok: 'here' } }, ['here']])
  })
})
