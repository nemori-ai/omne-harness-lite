// The two gates a worker asks before it does a unit's work, and the rules of who keeps a unit across restarts.
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  sessionDomainOf,
  type DomainRef,
  type HoldAnswer,
  type SqlStorage,
  type StandAnswer,
} from '@omne-harness/sql-contract'
import {
  gateOf,
  ownsSystemOf,
  ownsTenantOf,
  SYSTEM_UNIT_DOMAIN,
  systemUnitOf,
  TENANT_UNIT_DOMAIN,
  tenantStandOf,
  tenantUnitOf,
} from '../src/unit-gate.ts'
import { UNIT_OWNERS_FILE, unitLeases } from '../src/unit-leases.ts'

const UNITS = Symbol.for('@omne-harness/sqlite-provider/units')

function holding(answer: HoldAnswer, more: Record<string, unknown> = {}) {
  const asked: DomainRef[] = []
  const units = {
    hold: async (domain: DomainRef) => {
      asked.push(domain)
      return answer
    },
    present: async () => 'present',
    ...more,
  }
  const storage = { [UNITS]: units } as unknown as SqlStorage
  return { storage, asked }
}

const elsewhere: HoldAnswer = { kind: 'held', epoch: 3, owner: 'worker-2' }
const away: HoldAnswer = { kind: 'unavailable', diagnostic: 'storage_service_gone' }

describe('the gate of a session unit', () => {
  it('holds the domain of the session under its tenant, and says held once the storage opened it', async () => {
    const { storage, asked } = holding({ kind: 'opened', epoch: 1 })
    expect(await gateOf(storage)?.hold({ tenant: 'tenant-a', session: 's-1' })).toEqual({
      kind: 'held',
    })
    expect(asked).toEqual([
      {
        scope: { kind: 'tenant', tenant: 'tenant-a' },
        transactionDomain: sessionDomainOf('tenant-a', 's-1'),
      },
    ])
  })

  it('names the owner of a unit another worker holds, and passes on why it could not ask', async () => {
    expect(await gateOf(holding(elsewhere).storage)?.hold({ tenant: 't', session: 's' })).toEqual({
      kind: 'elsewhere',
      owner: 'worker-2',
    })
    expect(await gateOf(holding(away).storage)?.hold({ tenant: 't', session: 's' })).toEqual(away)
  })

  it('refuses a session that was never written before it holds anything, and cannot hold one it cannot see', async () => {
    const presence = (seen: 'present' | 'missing' | 'unknown') => {
      const looked: DomainRef[] = []
      const present = async (domain: DomainRef) => {
        looked.push(domain)
        return seen
      }
      const { storage, asked } = holding({ kind: 'opened', epoch: 1 }, { present })
      return { gate: gateOf(storage), asked, looked }
    }
    const missing = presence('missing')
    expect(await missing.gate?.hold({ tenant: 't', session: 's' })).toEqual({ kind: 'refused' })
    expect([missing.asked, missing.looked.map(domain => domain.transactionDomain)]).toEqual([
      [],
      [sessionDomainOf('t', 's')],
    ])
    const unknown = presence('unknown')
    expect(await unknown.gate?.hold({ tenant: 't', session: 's' })).toEqual({
      kind: 'unavailable',
      diagnostic: 'unit_presence_unknown',
    })
    expect(unknown.asked).toEqual([])
    const present = presence('present')
    expect(await present.gate?.hold({ tenant: 't', session: 's' })).toEqual({ kind: 'held' })
    expect(present.asked).toHaveLength(1)
  })

  it('throws when given a storage not made by sqlite-provider', () => {
    expect(() => gateOf({} as SqlStorage)).toThrow('not made by sqlite-provider')
    expect(() => tenantUnitOf({} as SqlStorage)).toThrow('not made by sqlite-provider')
    expect(() => systemUnitOf({} as SqlStorage)).toThrow('not made by sqlite-provider')
  })
})

describe('the gate of a tenant unit', () => {
  it('holds the one domain that stands for the work of the whole tenant', async () => {
    const { storage, asked } = holding({ kind: 'opened', epoch: 1 })
    expect(await tenantUnitOf(storage)?.hold('tenant-a')).toEqual({ kind: 'held' })
    expect(asked).toEqual([
      { scope: { kind: 'tenant', tenant: 'tenant-a' }, transactionDomain: TENANT_UNIT_DOMAIN },
    ])
    expect(TENANT_UNIT_DOMAIN).toBe('unit/tenant')
  })

  it('names the owner when another worker runs the tenant, and passes on why it could not ask', async () => {
    expect(await tenantUnitOf(holding(elsewhere).storage)?.hold('t')).toEqual({
      kind: 'elsewhere',
      owner: 'worker-2',
    })
    expect(await tenantUnitOf(holding(away).storage)?.hold('t')).toEqual(away)
  })
})

describe('where the tenant unit stands', () => {
  it('is asked of the ledger for the one domain of the tenant, and may take the unit only when told its owner is gone', async () => {
    const asked: unknown[] = []
    const answer: StandAnswer = {
      kind: 'held',
      epoch: 2,
      owner: 'worker-2',
      committed: { generation: 7, seq: 4 },
      lastByOthers: 3,
    }
    const storage = holding(
      { kind: 'opened', epoch: 1 },
      {
        stand: async (domain: DomainRef, moving?: boolean) => {
          asked.push([domain, moving])
          return answer
        },
      },
    ).storage
    const stand = tenantStandOf(storage)
    expect([await stand?.('tenant-a', false), await stand?.('tenant-a', true)]).toEqual([
      answer,
      answer,
    ])
    const domain = {
      scope: { kind: 'tenant', tenant: 'tenant-a' },
      transactionDomain: TENANT_UNIT_DOMAIN,
    }
    expect(asked).toEqual([
      [domain, false],
      [domain, true],
    ])
  })

  it('throws when given a storage not made by sqlite-provider', () => {
    expect(() => tenantStandOf({} as SqlStorage)).toThrow('not made by sqlite-provider')
  })
})

describe('whether a tenant’s work is this process’s, asked of the tenant unit at the moment', () => {
  it('is yes only while the unit is held here: elsewhere, not reachable, or a throw is no', async () => {
    expect(await ownsTenantOf(holding({ kind: 'opened', epoch: 1 }).storage)('t')).toBe(true)
    expect(await ownsTenantOf(holding(elsewhere).storage)('t')).toBe(false)
    expect(await ownsTenantOf(holding(away).storage)('t')).toBe(false)
    const throwing = {
      [UNITS]: {
        hold: async () => {
          throw new Error('the storage service is away')
        },
      },
    } as unknown as SqlStorage
    expect(await ownsTenantOf(throwing)('t')).toBe(false)
  })

  it('throws when given a storage not made by sqlite-provider', () => {
    expect(() => ownsTenantOf({} as SqlStorage)).toThrow('not made by sqlite-provider')
  })
})

describe('the gate of the system unit', () => {
  it('holds the one domain of the system scope that stands for its work', async () => {
    const { storage, asked } = holding({ kind: 'opened', epoch: 1 })
    expect(await systemUnitOf(storage)?.hold()).toEqual({ kind: 'held' })
    expect(asked).toEqual([{ scope: { kind: 'system' }, transactionDomain: 'unit/system' }])
    expect(SYSTEM_UNIT_DOMAIN).toBe('unit/system')
  })

  it('names the owner when another worker runs the system scope, and passes on why it could not ask', async () => {
    expect(await systemUnitOf(holding(elsewhere).storage)?.hold()).toEqual({
      kind: 'elsewhere',
      owner: 'worker-2',
    })
    expect(await systemUnitOf(holding(away).storage)?.hold()).toEqual(away)
  })
})

describe('whether the work of the system scope is this process’s, asked of the system unit at the moment', () => {
  it('is yes only while the unit is held here, and for a storage that holds no units', async () => {
    expect(await ownsSystemOf(holding({ kind: 'opened', epoch: 1 }).storage)()).toBe(true)
    expect(await ownsSystemOf(holding(elsewhere).storage)()).toBe(false)
    expect(await ownsSystemOf(holding(away).storage)()).toBe(false)
    const throwing = {
      [UNITS]: {
        hold: async () => {
          throw new Error('the storage service is away')
        },
      },
    } as unknown as SqlStorage
    expect(await ownsSystemOf(throwing)()).toBe(false)
  })
})

describe('the rules of the units of one state directory', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'unit-leases-')))
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('writes the owners under the storage root, and keeps a unit only for a worker this distribution runs', () => {
    const rules = unitLeases({ stateRoot: root, distribution: { workers: 2 } })
    expect(existsSync(join(root, 'storage', UNIT_OWNERS_FILE))).toBe(true)
    expect(UNIT_OWNERS_FILE).toBe('unit-owners.sqlite')
    expect(
      ['worker-1', 'worker-2', 'worker-3', 'storage'].map(owner => rules.serves?.(owner)),
    ).toEqual([true, true, false, false])
    rules.book?.write('tenant-a/session/s-1', { epoch: 4, owner: 'worker-2' })
    expect(rules.book?.read()).toEqual(
      new Map([['tenant-a/session/s-1', { epoch: 4, owner: 'worker-2' }]]),
    )
    ;(rules.book as { close?: () => void } | undefined)?.close?.()
  })
})
