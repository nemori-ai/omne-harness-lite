import { describe, expect, it } from 'vitest'
import type { AssetsLocal } from '@omne-harness/assets-local'
import type { DomainRef, TenantDomainLookup } from '@omne-harness/sql-contract'
import { TenantAssetsHost, scanOf } from '../../../src/rows/tenant-assets/host.ts'

function fake(tenant: string) {
  let closed = 0
  const assets = {
    tenant,
    close: async () => {
      closed += 1
    },
  } as unknown as AssetsLocal
  return { assets, closed: () => closed }
}

function setup(registered: readonly string[]) {
  const opened: string[] = []
  const made = new Map<string, ReturnType<typeof fake>>()
  let gate: Promise<void> = Promise.resolve()
  const domains: TenantDomainLookup = {
    async lookup({ tenant }) {
      return registered.includes(tenant)
        ? {
            kind: 'ready',
            domain: { scope: { kind: 'tenant', tenant }, transactionDomain: tenant },
          }
        : { kind: 'unregistered' }
    },
  }
  const host = new TenantAssetsHost({
    domains,
    async open(domain: DomainRef) {
      const tenant = domain.scope.kind === 'tenant' ? domain.scope.tenant : 'system'
      opened.push(tenant)
      await gate
      const one = fake(tenant)
      made.set(tenant, one)
      return one.assets
    },
  })
  return {
    host,
    opened,
    made,
    hold() {
      let release = () => {}
      gate = new Promise(resolve => {
        release = resolve
      })
      return () => release()
    },
  }
}

describe('the tenant assets host: one local assets per tenant', () => {
  it('同一个租户并发取两次是同一份，只开一次（恢复随开只跑一次）', async () => {
    const w = setup(['alpha'])
    const release = w.hold()
    const first = w.host.open('alpha')
    const second = w.host.open('alpha')
    release()
    const [a, b] = await Promise.all([first, second])
    expect(a).toBe(b)
    expect(await w.host.open('alpha')).toBe(a)
    expect(w.opened).toEqual(['alpha'])
  })

  it('按租户取已经开着的那几份：没开过的不因此去开，正在开的等它开完', async () => {
    const { host, opened, made, hold } = setup(['tenant-a', 'tenant-b', 'tenant-c'])
    await host.open('tenant-a')
    const release = hold()
    const opening = host.open('tenant-b')
    const asked = host.openedOf(['tenant-b', 'tenant-c', 'tenant-a'])
    release()
    await opening
    expect(await asked).toEqual([made.get('tenant-b')?.assets, made.get('tenant-a')?.assets])
    expect(opened).toEqual(['tenant-a', 'tenant-b'])
  })

  it('不同的租户各一份', async () => {
    const w = setup(['alpha', 'beta'])
    const a = await w.host.open('alpha')
    const b = await w.host.open('beta')
    expect(a).not.toBe(b)
    expect(w.opened).toEqual(['alpha', 'beta'])
  })

  it('租户域没登记：答没有，不记住失败，登记之后再取能开', async () => {
    const registered: string[] = []
    const w = setup(registered)
    expect(await w.host.open('alpha')).toBeUndefined()
    registered.push('alpha')
    expect(await w.host.open('alpha')).toBeDefined()
    expect(w.opened).toEqual(['alpha'])
  })

  it('查到的事务域属于别的租户：答没有，不开', async () => {
    const opened: string[] = []
    const host = new TenantAssetsHost({
      domains: {
        lookup: async () => ({
          kind: 'ready',
          domain: { scope: { kind: 'tenant', tenant: 'beta' }, transactionDomain: 'beta' },
        }),
      },
      async open(domain) {
        opened.push(domain.transactionDomain)
        return fake('beta').assets
      },
    })
    expect(await host.open('alpha')).toBeUndefined()
    expect(opened).toEqual([])
  })

  it('开的时候抛出：答没有，不记住失败', async () => {
    let fail = true
    const host = new TenantAssetsHost({
      domains: {
        lookup: async ({ tenant }) => ({
          kind: 'ready',
          domain: { scope: { kind: 'tenant', tenant }, transactionDomain: tenant },
        }),
      },
      async open(domain) {
        if (fail) throw new Error('the recovery scan could not read a record')
        return fake(domain.transactionDomain).assets
      },
    })
    expect(await host.open('alpha')).toBeUndefined()
    fail = false
    expect(await host.open('alpha')).toBeDefined()
  })

  it('关闭时关掉它开的每一份，之后答没有', async () => {
    const w = setup(['alpha', 'beta'])
    await w.host.open('alpha')
    await w.host.open('beta')
    await w.host.close()
    expect(w.made.get('alpha')?.closed()).toBe(1)
    expect(w.made.get('beta')?.closed()).toBe(1)
    expect(await w.host.open('alpha')).toBeUndefined()
  })

  it('开着的时候关闭：开成的那一份随即关掉，不交出去', async () => {
    const w = setup(['alpha'])
    const release = w.hold()
    const pending = w.host.open('alpha')
    const closing = w.host.close()
    release()
    expect(await pending).toBeUndefined()
    await closing
    expect(w.made.get('alpha')?.closed()).toBe(1)
  })

  it('答一个租户有没有资产可言：登记过的有，没登记过的没有，目录读不到或抛出时不知道', async () => {
    const w = setup(['alpha'])
    expect(await w.host.standing('alpha')).toBe('registered')
    expect(await w.host.standing('beta')).toBe('unregistered')
    expect(w.opened).toEqual([])
    const unread = new TenantAssetsHost({
      domains: { lookup: async () => ({ kind: 'unavailable', diagnostic: 'down' }) },
      open: async () => fake('x').assets,
    })
    expect(await unread.standing('alpha')).toBe('unknown')
    const broken = new TenantAssetsHost({
      domains: {
        lookup: async () => {
          throw new Error('the directory broke')
        },
      },
      open: async () => fake('x').assets,
    })
    expect(await broken.standing('alpha')).toBe('unknown')
  })

  it('目录交回别的租户的域时，答不知道', async () => {
    const other = new TenantAssetsHost({
      domains: {
        lookup: async () => ({
          kind: 'ready',
          domain: { scope: { kind: 'tenant', tenant: 'beta' }, transactionDomain: 'beta' },
        }),
      },
      open: async () => fake('x').assets,
    })
    expect(await other.standing('alpha')).toBe('unknown')
  })
})

describe('the tenant assets host: a write registers the tenant, a read does not', () => {
  function registering(answer: 'ready' | 'unavailable' | 'throws' = 'ready') {
    const registered: string[] = []
    const asked: string[] = []
    const w = setup(registered)
    const host = new TenantAssetsHost({
      domains: {
        lookup: async ({ tenant }) =>
          registered.includes(tenant)
            ? {
                kind: 'ready',
                domain: { scope: { kind: 'tenant', tenant }, transactionDomain: tenant },
              }
            : { kind: 'unregistered' },
      },
      open: async domain => {
        w.opened.push(domain.transactionDomain)
        return fake(domain.transactionDomain).assets
      },
      async register(tenant) {
        asked.push(tenant)
        if (answer === 'throws') throw new Error('the registry is down')
        if (answer === 'ready') registered.push(tenant)
        return answer === 'ready'
      },
    })
    return { host, asked, registered, opened: w.opened }
  }

  it('P10：从没登记过的租户，写时先登记再开；之后读也开得到', async () => {
    const w = registering()
    expect(await w.host.open('alpha')).toBeUndefined()
    expect(w.asked).toEqual([])
    expect(await w.host.openForWriting('alpha')).toBeDefined()
    expect(w.asked).toEqual(['alpha'])
    expect(await w.host.open('alpha')).toBeDefined()
    expect(w.opened).toEqual(['alpha'])
  })

  it('已登记的租户写时不再登记', async () => {
    const w = registering()
    w.registered.push('alpha')
    expect(await w.host.openForWriting('alpha')).toBeDefined()
    expect(w.asked).toEqual([])
  })

  it('登记不成或抛出：答没有，不开', async () => {
    for (const answer of ['unavailable', 'throws'] as const) {
      const w = registering(answer)
      expect(await w.host.openForWriting('alpha')).toBeUndefined()
      expect(w.opened).toEqual([])
    }
  })

  it('目录读不出时不登记：不知道不当作没登记', async () => {
    const asked: string[] = []
    const host = new TenantAssetsHost({
      domains: {
        lookup: async () => {
          throw new Error('the directory is down')
        },
      },
      open: async () => fake('x').assets,
      register: async tenant => (asked.push(tenant), true),
    })
    expect(await host.openForWriting('alpha')).toBeUndefined()
    expect(asked).toEqual([])
  })
})

describe('which recovery scan a process runs as it opens the assets of a tenant', () => {
  it('the whole one where the tenant’s work is this process’s, or nothing says whose it is', async () => {
    expect(await scanOf(async () => true, 'alpha')).toBe('whole')
    expect(await scanOf(undefined, 'alpha')).toBe('whole')
    expect(await scanOf(async () => false, undefined)).toBe('whole')
  })

  it('only its own staging area where another process does the tenant’s work, or the tenant unit cannot be asked', async () => {
    const asked: string[] = []
    const elsewhere = async (tenant: string) => {
      asked.push(tenant)
      return false
    }
    expect(await scanOf(elsewhere, 'alpha')).toBe('own')
    expect(asked).toEqual(['alpha'])
    expect(await scanOf(() => Promise.reject(new Error('away')), 'alpha')).toBe('own')
  })
})
