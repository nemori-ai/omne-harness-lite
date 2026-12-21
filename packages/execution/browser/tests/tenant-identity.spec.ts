import { describe, expect, it } from 'vitest'
import type {
  BrowserCookie,
  BrowserDriver,
  BrowserStorageOrigin,
  TenantIdentityKeep,
  Timers,
} from '@omne-harness/browser'
import { TENANT_IDENTITY, TenantIdentity } from '../src/tenant-identity.ts'

const timers: Timers = { after: () => () => {} }

const cookie = (name: string, domain: string): BrowserCookie => ({
  name,
  value: 'v',
  domain,
  hostOnly: true,
  path: '/',
  secure: false,
  httpOnly: false,
  sameSite: 'lax',
  expires: null,
})

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>(done => {
    resolve = done
  })
  return { promise, resolve }
}

const tick = async () => {
  for (let turn = 0; turn < 6; turn += 1) await new Promise(resolve => setImmediate(resolve))
}

function fakeDriver() {
  let listener: ((identity: string) => void) | undefined
  let storageListener: ((identity: string) => void) | undefined
  let exported: () => Promise<readonly BrowserCookie[]> = async () => []
  let imported: () => Promise<void> = async () => {}
  let storageExported: () => Promise<readonly BrowserStorageOrigin[]> = async () => []
  let storageImported: readonly BrowserStorageOrigin[] = []
  const calls = { imports: 0, exports: 0, forgets: 0, storageImports: 0, storageExports: 0 }
  const driver: BrowserDriver = {
    ended: new Promise(() => {}),
    open: async () => {
      throw new Error('unused')
    },
    forget: async () => {
      calls.forgets += 1
    },
    export: async () => {
      calls.exports += 1
      return exported()
    },
    import: async () => {
      calls.imports += 1
      return imported()
    },
    onCookies: seen => {
      listener = seen
    },
    exportStorage: async () => {
      calls.storageExports += 1
      return storageExported()
    },
    importStorage: async (_identity, origins) => {
      calls.storageImports += 1
      storageImported = origins
    },
    onStorage: seen => {
      storageListener = seen
    },
    stop: async () => {},
  }
  return {
    driver,
    calls,
    cookiesChanged: (identity: string) => listener?.(identity),
    storageChanged: (identity: string) => storageListener?.(identity),
    setExport: (next: () => Promise<readonly BrowserCookie[]>) => {
      exported = next
    },
    setImport: (next: () => Promise<void>) => {
      imported = next
    },
    setStorageExport: (next: () => Promise<readonly BrowserStorageOrigin[]>) => {
      storageExported = next
    },
    storageImported: () => storageImported,
  }
}

describe('the tenant identity across browser processes', () => {
  it('does not let a failed load of an old process clear the load of the new one', async () => {
    const loads: ReturnType<
      typeof deferred<ReadonlyMap<string, readonly BrowserCookie[]> | 'unavailable'>
    >[] = []
    const keep: TenantIdentityKeep = {
      load: () => {
        const pending = deferred<ReadonlyMap<string, readonly BrowserCookie[]> | 'unavailable'>()
        loads.push(pending)
        return pending.promise
      },
      put: async () => {},
      remove: async () => {},
      loadStorage: async () => new Map(),
      putStorage: async () => {},
      removeStorage: async () => {},
      clear: async () => 'cleared',
      lost: () => {},
    }
    const identity = new TenantIdentity(keep, timers)
    const first = fakeDriver()
    const second = fakeDriver()
    const oldReady = identity.ready(first.driver)
    await tick()
    expect(loads).toHaveLength(1)
    const newReady = identity.ready(second.driver)
    loads[0]!.resolve('unavailable')
    expect(await oldReady).toBe('unavailable')
    await tick()
    expect(loads).toHaveLength(2)
    const again = identity.ready(second.driver)
    expect(loads).toHaveLength(2)
    loads[1]!.resolve(new Map([['site.test', [cookie('sid', 'site.test')]]]))
    expect(await newReady).toBe('ready')
    expect(await again).toBe('ready')
    expect(second.calls.imports).toBe(1)
  })

  it('drops the keep of a process that ended while its cookies were being exported', async () => {
    const loads: ReturnType<
      typeof deferred<ReadonlyMap<string, readonly BrowserCookie[]> | 'unavailable'>
    >[] = []
    const written: string[] = []
    const keep: TenantIdentityKeep = {
      load: () => {
        const pending = deferred<ReadonlyMap<string, readonly BrowserCookie[]> | 'unavailable'>()
        loads.push(pending)
        return pending.promise
      },
      put: async domain => {
        written.push(domain)
      },
      remove: async () => {},
      loadStorage: async () => new Map(),
      putStorage: async () => {},
      removeStorage: async () => {},
      clear: async () => 'cleared',
      lost: () => {},
    }
    const identity = new TenantIdentity(keep, timers)
    const first = fakeDriver()
    const second = fakeDriver()
    const exported = deferred<readonly BrowserCookie[]>()
    first.setExport(() => exported.promise)
    const firstReady = identity.ready(first.driver)
    await tick()
    loads[0]!.resolve(new Map())
    expect(await firstReady).toBe('ready')
    first.cookiesChanged(TENANT_IDENTITY)
    const keeping = identity.keep()
    await tick()
    const secondReady = identity.ready(second.driver)
    exported.resolve([cookie('sid', 'site.test')])
    await keeping
    await tick()
    loads[1]!.resolve(new Map())
    expect(await secondReady).toBe('ready')
    expect(written).toEqual([])
  })

  it('loads, keeps and clears the bounded local-storage snapshot with the tenant identity', async () => {
    const stored = new Map<string, Readonly<Record<string, string>>>([
      ['https://a.test', { jwt: 'kept' }],
    ])
    const writes: string[] = []
    const keep: TenantIdentityKeep = {
      load: async () => new Map(),
      put: async () => {},
      remove: async () => {},
      loadStorage: async () => new Map(stored),
      putStorage: async (origin, items) => {
        writes.push(`${origin}:${JSON.stringify(items)}`)
        stored.set(origin, items)
      },
      removeStorage: async origin => {
        writes.push(`remove:${origin}`)
        stored.delete(origin)
      },
      clear: async () => {
        stored.clear()
        return 'cleared'
      },
      lost: () => {},
    }
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    expect(driver.calls.storageImports).toBe(1)
    expect(driver.storageImported()).toEqual([{ origin: 'https://a.test', items: { jwt: 'kept' } }])
    driver.setStorageExport(async () => [
      { origin: 'https://a.test', items: { jwt: 'kept' } },
      { origin: 'https://b.test', items: { device: 'd1' } },
    ])
    driver.storageChanged(TENANT_IDENTITY)
    await identity.keep()
    expect(writes).toEqual(['https://b.test:{"device":"d1"}'])
    expect(driver.calls.storageExports).toBe(1)
    driver.setStorageExport(async () => [])
    driver.storageChanged(TENANT_IDENTITY)
    await identity.keep()
    expect(writes).toEqual([
      'https://b.test:{"device":"d1"}',
      'remove:https://a.test',
      'remove:https://b.test',
    ])
    expect(await identity.clear()).toBe('cleared')
    expect(stored.size).toBe(0)
  })
})
