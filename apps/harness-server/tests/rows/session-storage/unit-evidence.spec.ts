import { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { readTenantText } from '@omne-harness/public-contract'
import { sessionDomainOf, type DomainRef, type SqlStorage } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { holdUnitEvidence, UnitEvidence } from '../../../src/contact-evidence.ts'
import {
  bindUnitEvidence,
  slotUnitOf,
  tellingUnheld,
} from '../../../src/rows/session-storage/unit-evidence.ts'
import { unitNamed } from '../../../src/route-request.ts'

const tenantText = JSON.stringify({
  organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
  account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
})
const tenant = readTenantText(tenantText) as TenantId
const keyOf = (domain: DomainRef) =>
  `${domain.scope.kind === 'tenant' ? domain.scope.tenant : 'system'}/${domain.transactionDomain}`

function storageHolding(held: Set<string>, opens: string[] = []): SqlStorage {
  return {
    holding: (domain: DomainRef) => (held.has(keyOf(domain)) ? 3 : undefined),
    hold: (domain: DomainRef) => {
      opens.push(keyOf(domain))
      held.add(keyOf(domain))
      return Promise.resolve({ kind: 'opened', epoch: 3 })
    },
  } as unknown as SqlStorage
}

describe('the pending sessions a worker does not hold', () => {
  const answer = { ok: { sessions: ['ses_a', 'ses_b'], next: null } }
  const pending = () => Promise.resolve(answer)

  it('are told by the key the front door routes them under, and the held ones are not told', async () => {
    const held = new Set([`${tenantText}/${sessionDomainOf(tenantText, 'ses_a')}`])
    const told: (readonly string[])[] = []
    const read = tellingUnheld(storageHolding(held), pending, units => told.push(units))
    expect(await read({ tenant })).toBe(answer)
    expect(told).toEqual([[`${tenantText.toLowerCase()}/ses_b`]])
    expect(unitNamed(told[0]?.[0])).toEqual({ tenant: tenantText, session: 'ses_b' })
  })

  it('tell nothing when all are held, when the read failed, or when nobody listens', async () => {
    const all = new Set(
      ['ses_a', 'ses_b'].map(session => `${tenantText}/${sessionDomainOf(tenantText, session)}`),
    )
    const told: (readonly string[])[] = []
    await tellingUnheld(storageHolding(all), pending, units => told.push(units))({ tenant })
    const failed = { failure: { kind: 'unavailable' } }
    const failing = tellingUnheld(
      storageHolding(new Set()),
      () => Promise.resolve(failed),
      units => told.push(units),
    )
    expect(await failing({ tenant })).toBe(failed)
    expect(told).toEqual([])
    expect(tellingUnheld(storageHolding(new Set()), pending, null)).toBe(pending)
    expect(tellingUnheld({} as SqlStorage, pending, units => told.push(units))).toBe(pending)
  })
})

const WHO = { pid: 4242, startedAt: '2026-12-07T01:02:03.000Z' }
const BY = 'pid=4242 started=2026-12-07T01:02:03.000Z'

describe('what a worker tells its entry it holds', () => {
  it('claims the unit of its slot at the start, so a call of the slot can be proven lost', async () => {
    const root = new Context()
    const evidence = new UnitEvidence(WHO)
    holdUnitEvidence(root, evidence)
    const opens: string[] = []
    const storage = storageHolding(new Set(), opens)
    await bindUnitEvidence(root, {
      storage,
      slot: 'local-2',
      tenantDomains: { lookup: () => Promise.resolve({ kind: 'unregistered' }) },
    })
    expect(opens).toEqual([keyOf(slotUnitOf('local-2'))])
    expect(evidence.call('c1')).toEqual({
      owner: '@omne-harness/harness-server',
      record: 'unit-lock',
      revision: `system/unit/slot/local-2@3 ${BY}`,
      digest: 'call:c1',
    })
    expect(await evidence.agent('a1', { tenant, execution: 'run_1/execution' })).toBeNull()
  })

  it('passes on what its storage says about the file a lock is on', async () => {
    const root = new Context()
    const evidence = new UnitEvidence(WHO)
    holdUnitEvidence(root, evidence)
    const storage = {
      ...storageHolding(new Set()),
      heldFile: (domain: DomainRef) =>
        domain.transactionDomain === 'unit/slot/local-2' ? { dev: 7, ino: 11 } : undefined,
    } as unknown as SqlStorage
    await bindUnitEvidence(root, {
      storage,
      slot: 'local-2',
      tenantDomains: { lookup: () => Promise.resolve({ kind: 'unregistered' }) },
    })
    expect(evidence.call('c1')?.revision).toBe(`system/unit/slot/local-2@3 ${BY} file=7:11`)
  })

  it('does nothing in a process that holds as nobody, or whose entry keeps no evidence', async () => {
    const root = new Context()
    const evidence = new UnitEvidence()
    holdUnitEvidence(root, evidence)
    await bindUnitEvidence(root, {
      storage: {} as SqlStorage,
      slot: 'local',
      tenantDomains: { lookup: () => Promise.resolve({ kind: 'unregistered' }) },
    })
    expect(evidence.call('c1')).toBeNull()
    const opens: string[] = []
    await bindUnitEvidence(new Context(), {
      storage: storageHolding(new Set(), opens),
      slot: 'local',
      tenantDomains: { lookup: () => Promise.resolve({ kind: 'unregistered' }) },
    })
    expect(opens).toEqual([])
  })

  const tenantDomain: DomainRef = {
    scope: { kind: 'tenant', tenant: tenantText },
    transactionDomain: 'tenant/of-the-tenant',
  }
  const sessionKey = `${tenantText}/${sessionDomainOf(tenantText, 'ses_a')}`

  /** A worker whose index says the execution belongs to `ses_a`, and whose storage holds what `held` names. */
  async function bound(
    held: Set<string>,
    index: unknown,
    lookup: unknown = { kind: 'ready', domain: tenantDomain },
  ) {
    const root = new Context()
    const evidence = new UnitEvidence(WHO)
    holdUnitEvidence(root, evidence)
    const reads: unknown[] = []
    const opens: string[] = []
    const storage = {
      ...storageHolding(held, opens),
      database: {},
      read: (request: {
        domain: DomainRef
        handler: string
        input: unknown
        requestKey: string
      }) => {
        reads.push([request.domain, request.input])
        return Promise.resolve(
          index === 'unreadable'
            ? { kind: 'unavailable', requestKey: request.requestKey, reason: 'domain_unavailable' }
            : { kind: 'read', requestKey: request.requestKey, output: index },
        )
      },
    } as unknown as SqlStorage
    await bindUnitEvidence(root, {
      storage,
      slot: 'local-2',
      tenantDomains: { lookup: () => Promise.resolve(lookup as never) },
    })
    return { evidence, reads, opens, held }
  }

  const row = { session: 'ses_a', run: 'run_1', position: '1' }
  const about = { tenant, execution: 'run_1/execution' }

  it('proves an agent instance under the session its execution belongs to, found in the index of the tenant', async () => {
    const { evidence, reads } = await bound(new Set([sessionKey]), row)
    expect(await evidence.agent('a1', about)).toEqual({
      owner: '@omne-harness/harness-server',
      record: 'unit-lock',
      revision: `${sessionKey}@3 ${BY}`,
      digest: 'instance:a1',
    })
    expect(reads).toEqual([[tenantDomain, { tenant: tenantText, execution: 'run_1/execution' }]])
  })

  it('proves nothing for an agent instance whose session this process does not hold or cannot find', async () => {
    expect(await (await bound(new Set(), row)).evidence.agent('a1', about)).toBeNull()
    expect(await (await bound(new Set([sessionKey]), null)).evidence.agent('a1', about)).toBeNull()
    expect(
      await (await bound(new Set([sessionKey]), 'unreadable')).evidence.agent('a1', about),
    ).toBeNull()
    const away = await bound(new Set([sessionKey]), row, { kind: 'unregistered' })
    expect(await away.evidence.agent('a1', about)).toBeNull()
    expect(away.reads).toEqual([])
    const stranger = {
      tenant: { organization: 'o', account: 'a' } as unknown as TenantId,
      execution: 'e',
    }
    expect(
      await (await bound(new Set([sessionKey]), row)).evidence.agent('a1', stranger),
    ).toBeNull()
  })

  it('asks for the unit of its slot again, once, when it finds it no longer holds it', async () => {
    const { evidence, opens, held } = await bound(new Set(), row)
    expect(opens).toHaveLength(1)
    held.clear()
    expect(evidence.tool('t1')).toBeNull()
    await new Promise(resolve => setImmediate(resolve))
    expect(opens).toEqual([keyOf(slotUnitOf('local-2')), keyOf(slotUnitOf('local-2'))])
    expect(evidence.call('c1')?.digest).toBe('call:c1')
    expect(evidence.tool('t1')?.digest).toBe('instance:t1')
    expect(opens).toHaveLength(2)
  })

  it('names the unit of a slot under the system scope', () => {
    expect(slotUnitOf('local-2')).toEqual({
      scope: { kind: 'system' },
      transactionDomain: 'unit/slot/local-2',
    })
  })

  it('stops giving evidence once its binding is disposed with the storage row', async () => {
    const root = new Context()
    const evidence = new UnitEvidence(WHO)
    holdUnitEvidence(root, evidence)
    const fiber = root.plugin({
      name: 'holder',
      apply: (ctx: Context) =>
        bindUnitEvidence(ctx, {
          storage: storageHolding(new Set()),
          slot: 'local-2',
          tenantDomains: { lookup: () => Promise.resolve({ kind: 'unregistered' }) },
        }),
    })
    await fiber
    expect(evidence.call('c1')?.digest).toBe('call:c1')
    await fiber.dispose()
    expect(evidence.call('c1')).toBeNull()
  })
})
