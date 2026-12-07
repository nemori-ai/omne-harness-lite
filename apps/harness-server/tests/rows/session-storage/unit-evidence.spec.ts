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
})
