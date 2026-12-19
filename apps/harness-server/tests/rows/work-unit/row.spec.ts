// The two things the work-unit row decides for the tenant jobs: which tenants there are, and whether this process holds one.
import { describe, expect, it } from 'vitest'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  noticesToHolder,
  tenantHold,
  tenantsOf,
  withClaimed,
  workUnitConfig,
} from '../../../src/rows/work-unit/index.ts'

const TEXT_A = JSON.stringify({
  organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
  account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
})
const tenantA = ((): TenantId => {
  const parsed = tenantCodec.parse(TEXT_A)
  if (!parsed.ok) throw new Error('the fixture tenant must parse')
  return parsed.value
})()

const directory = (answer: unknown, asked: unknown[] = []) =>
  ({
    enumerate: async (input: unknown) => {
      asked.push(input)
      if (answer instanceof Error) throw answer
      return answer
    },
  }) as never

const entry = (tenant: string, kind = 'tenant') => ({
  tenant,
  domain: { scope: kind === 'tenant' ? { kind, tenant } : { kind }, transactionDomain: 'd' },
})

describe('the tenants the work-unit row runs jobs for', () => {
  it('are the tenants the directory lists under a tenant scope, asked as the scanner', async () => {
    const asked: unknown[] = []
    const listing = {
      kind: 'ready',
      entries: [entry(TEXT_A), entry('not a tenant'), entry(TEXT_A, 'system')],
    }
    expect(await tenantsOf(directory(listing, asked), 'the scanner')).toEqual([tenantA])
    expect(asked).toEqual([{ principal: 'the scanner' }])
  })

  it('cannot be told when the directory cannot say or fails, which is not listing none', async () => {
    expect(await tenantsOf(directory({ kind: 'unavailable' }), 's')).toBeUndefined()
    expect(await tenantsOf(directory(undefined), 's')).toBeUndefined()
    expect(await tenantsOf(directory(new Error('the directory is away')), 's')).toBeUndefined()
  })
})

describe('the tenants a beat runs for', () => {
  it('add a tenant this process claimed that the directory does not list yet, once, and nothing that is no tenant', () => {
    expect(withClaimed([], [TEXT_A])).toEqual([tenantA])
    expect(withClaimed([tenantA], [TEXT_A])).toEqual([tenantA])
    expect(withClaimed([tenantA], ['not a tenant'])).toEqual([tenantA])
  })

  it('cannot be told while the directory cannot be read, claimed tenants or not', () => {
    expect(withClaimed(undefined, [TEXT_A])).toBeUndefined()
  })
})

describe('whether this process holds the unit of a tenant', () => {
  const asking = (answer: 'provider' | 'reader' | 'unknown' | Error) => {
    const asked: string[] = []
    const hold = tenantHold({
      provider: async ref => {
        asked.push(ref)
        if (answer instanceof Error) throw answer
        return answer
      },
    })
    return { asked, hold }
  }

  it('is held when this process is the provider of the governance of the tenant, asked by its text', async () => {
    const { asked, hold } = asking('provider')
    expect(await hold(tenantA)).toBe('held')
    expect(asked).toEqual([TEXT_A])
  })

  it('is elsewhere when another process is, and unavailable when the governance cannot be opened, cannot be asked or the tenant has no text', async () => {
    expect(await asking('reader').hold(tenantA)).toBe('elsewhere')
    expect(await asking('unknown').hold(tenantA)).toBe('unavailable')
    expect(await asking(new Error('not open yet')).hold(tenantA)).toBe('unavailable')
    const { asked, hold } = asking('provider')
    expect(await hold({ organization: 'o', account: 'a' } as unknown as TenantId)).toBe(
      'unavailable',
    )
    expect(asked).toEqual([])
  })
})

describe('the commits a holder is told of', () => {
  const notices = { subscribe: () => () => undefined }
  const storage = { [Symbol.for('omne-harness.sqlite-provider.notices')]: notices } as never

  it('are those of the storage when other processes commit in the tenants it holds', () => {
    expect(noticesToHolder(storage, true)).toBe(notices)
  })

  it('are none in a process that is alone: every commit is its own, and it hands on at each', () => {
    expect(noticesToHolder(storage, false)).toBeUndefined()
    expect(workUnitConfig.parse({})).toEqual({ tickMs: 15_000, othersCommit: false })
    expect(workUnitConfig.parse({ othersCommit: true }).othersCommit).toBe(true)
  })
})
