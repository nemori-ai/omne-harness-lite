import { inProcessPrincipalAuthority, type PrincipalAuthority } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import {
  ABSENT,
  createSessionCalls,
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

/** A worker of a daemon whose body asks the ledger who holds a session, as `createBody` does. */
function workerOf(bus: Bus, self: string, holder: () => Holder): Locality {
  return {
    slots: () => ['worker-1', 'worker-2'],
    selfSlot: () => self,
    body<A, R>(topic: string, of: (asking: A) => UnitRef, here: Here<A, R>) {
      bus.set(`${topic}@${self}`, here as Here<unknown, unknown>)
      return {
        async ask(asking: A): Promise<Asked<R>> {
          const local = await here.answer(asking)
          if (local !== ABSENT) return { kind: 'answered', answer: local }
          if (of(asking).kind !== 'session') throw new Error('a session call names its session')
          const owner = holder()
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

function daemon(holder: () => Holder) {
  const bus: Bus = new Map()
  const ran: Array<[string, unknown]> = []
  const process = (self: string) => {
    const authority = inProcessPrincipalAuthority()
    const calls = createSessionCalls({
      locality: workerOf(bus, self, holder),
      topic: 'session.intake',
      verifier: () => authority.verifier,
      issuer: () => authority.issuer,
      ops: {
        accept: async (input: SlotAccess) => {
          const checked = await authority.verifier.verify(input.principal)
          ran.push([self, checked.kind])
          return { ok: { input: input['session'], by: self } }
        },
      },
    })
    return { calls, authority }
  }
  return { one: process('worker-1'), two: process('worker-2'), ran }
}

describe('a call on a session is made by the process that holds the session', () => {
  it('a session another worker holds is answered there, under a principal that process issued', async () => {
    const { one, ran } = daemon(() => 'worker-2')
    const said = await one.calls.call('accept', {
      principal: actingFor(one.authority),
      tenant: TENANT,
      session: 'ses_1',
    })
    expect(said).toEqual({ kind: 'answered', answer: { ok: { input: 'ses_1', by: 'worker-2' } } })
    expect(ran).toEqual([['worker-2', 'verified']])
  })

  it('a session this worker holds, or that nobody holds, is answered here as it came', async () => {
    for (const holder of ['worker-1', null] as const) {
      const { one, ran } = daemon(() => holder)
      const principal = actingFor(one.authority)
      const said = await one.calls.call('accept', { principal, tenant: TENANT, session: 'ses_1' })
      expect(said).toEqual({ kind: 'answered', answer: { ok: { input: 'ses_1', by: 'worker-1' } } })
      expect(ran).toEqual([['worker-1', 'verified']])
    }
  })

  it('a holder that fell or a ledger that cannot say makes the call unavailable, and nothing runs here', async () => {
    for (const [holder, diagnostic] of [
      ['down', 'unit_holder_down'],
      ['ledger-away', 'unit_ledger_unavailable'],
    ] as const) {
      const { one, ran } = daemon(() => holder)
      const said = await one.calls.call('accept', {
        principal: actingFor(one.authority),
        tenant: TENANT,
        session: 'ses_1',
      })
      expect(said).toEqual({ kind: 'unavailable', diagnostic })
      expect(ran).toEqual([])
    }
  })

  it('one process alone answers here without asking the ledger or checking the principal', async () => {
    const authority = inProcessPrincipalAuthority()
    const ran: string[] = []
    const calls = createSessionCalls({
      locality: {
        selfSlot: () => undefined,
        body: () => ({
          ask: () => Promise.reject(new Error('not asked')),
          withdraw: () => undefined,
        }),
      } as unknown as Locality,
      topic: 'session.intake',
      verifier: () => undefined,
      issuer: () => undefined,
      ops: { accept: async () => (ran.push('here'), { ok: 'here' }) },
    })
    const said = await calls.call('accept', {
      principal: actingFor(authority),
      tenant: TENANT,
      session: 'ses_1',
    })
    expect([said, ran]).toEqual([{ kind: 'answered', answer: { ok: 'here' } }, ['here']])
  })
})
