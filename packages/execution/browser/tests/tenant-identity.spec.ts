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
  let storageImport: () => Promise<void> = async () => {}
  const calls = {
    imports: 0,
    exports: 0,
    forgets: 0,
    storageImports: 0,
    storageExports: 0,
    cookieListeners: 0,
    storageListeners: 0,
  }
  const driver: BrowserDriver = {
    ended: new Promise(() => {}),
    open: async () => {
      throw new Error('unused')
    },
    onOpened: () => undefined,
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
      calls.cookieListeners += 1
      listener = seen
    },
    exportStorage: async () => {
      calls.storageExports += 1
      return storageExported()
    },
    importStorage: async (_identity, origins) => {
      calls.storageImports += 1
      storageImported = origins
      await storageImport()
    },
    onStorage: seen => {
      calls.storageListeners += 1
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
    setStorageImport: (next: () => Promise<void>) => {
      storageImport = next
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
      markUsed: async () => {},
      unmarkUsed: async () => {},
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
      markUsed: async () => {},
      unmarkUsed: async () => {},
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
      markUsed: async () => {},
      unmarkUsed: async () => {},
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

function kept(overrides: Partial<TenantIdentityKeep> = {}): TenantIdentityKeep {
  return {
    load: async () => new Map(),
    put: async () => {},
    remove: async () => {},
    loadStorage: async () => new Map(),
    putStorage: async () => {},
    markUsed: async () => {},
    unmarkUsed: async () => {},
    removeStorage: async () => {},
    clear: async () => 'cleared',
    lost: () => {},
    ...overrides,
  }
}

function quietTimers() {
  const items: { ms: number; run: () => void; cancelled: boolean }[] = []
  const timers: Timers = {
    after(ms, run) {
      const item = { ms, run, cancelled: false }
      items.push(item)
      return () => {
        item.cancelled = true
      }
    },
  }
  return { timers, items }
}

describe('the tenant identity guards', () => {
  it('drops the kept cache when the browser driver changes', async () => {
    let loads = 0
    const removed: string[] = []
    const keep = kept({
      load: async () => {
        loads += 1
        return loads === 1
          ? new Map([['site.test', [cookie('sid', 'site.test')]]])
          : ('unavailable' as const)
      },
      remove: async domain => {
        removed.push(domain)
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const first = fakeDriver()
    const second = fakeDriver()
    expect(await identity.ready(first.driver)).toBe('ready')
    expect(await identity.ready(second.driver)).toBe('unavailable')
    second.cookiesChanged(TENANT_IDENTITY)
    await identity.keep()
    expect(removed).toEqual([])
  })

  it('keeps the kept cache when clearing the tenant identity fails', async () => {
    const puts: string[] = []
    const keep = kept({
      load: async () => new Map([['site.test', [cookie('sid', 'site.test')]]]),
      clear: async () => 'unavailable',
      put: async domain => {
        puts.push(domain)
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    expect(await identity.clear()).toBe('unavailable')
    driver.setExport(async () => [cookie('sid', 'site.test')])
    driver.cookiesChanged(TENANT_IDENTITY)
    await identity.keep()
    expect(puts).toEqual([])
  })

  it('does not hush a pending quiet timer when the same driver readies again', async () => {
    const clock = quietTimers()
    const identity = new TenantIdentity(kept(), clock.timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    driver.cookiesChanged(TENANT_IDENTITY)
    expect(clock.items).toHaveLength(1)
    await identity.ready(driver.driver)
    expect(clock.items[0]?.cancelled).toBe(false)
  })

  it('hushes a pending quiet timer when another driver readies', async () => {
    const clock = quietTimers()
    const identity = new TenantIdentity(kept(), clock.timers)
    const first = fakeDriver()
    const second = fakeDriver()
    expect(await identity.ready(first.driver)).toBe('ready')
    first.cookiesChanged(TENANT_IDENTITY)
    expect(clock.items).toHaveLength(1)
    await identity.ready(second.driver)
    expect(clock.items[0]?.cancelled).toBe(true)
  })

  it('hushes a pending quiet timer when the browser ends', async () => {
    const clock = quietTimers()
    const identity = new TenantIdentity(kept(), clock.timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    driver.cookiesChanged(TENANT_IDENTITY)
    expect(clock.items).toHaveLength(1)
    identity.ended()
    expect(clock.items[0]?.cancelled).toBe(true)
  })

  it('watches cookie and storage changes only once for a driver', async () => {
    const keep = kept({ load: async () => 'unavailable' })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('unavailable')
    expect(await identity.ready(driver.driver)).toBe('unavailable')
    expect(driver.calls.cookieListeners).toBe(1)
    expect(driver.calls.storageListeners).toBe(1)
  })

  it('ignores cookie and storage changes of another identity', async () => {
    const identity = new TenantIdentity(kept(), timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    driver.cookiesChanged('session:a')
    await identity.keep()
    expect(driver.calls.exports).toBe(0)
    driver.storageChanged('session:a')
    await identity.keep()
    expect(driver.calls.storageExports).toBe(0)
  })

  it('does not read the keep for a load whose epoch ended before it started', async () => {
    let loads = 0
    const keep = kept({
      load: async () => {
        loads += 1
        return new Map()
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    const pending = identity.ready(driver.driver)
    identity.ended()
    expect(await pending).toBe('unavailable')
    expect(loads).toBe(0)
  })

  it.each([
    [
      'cookies',
      {
        load: async () => {
          throw new Error('keep gone')
        },
      },
    ],
    [
      'storage',
      {
        loadStorage: async () => {
          throw new Error('keep gone')
        },
      },
    ],
  ] satisfies readonly (readonly [string, Partial<TenantIdentityKeep>])[])(
    'answers unavailable when the keep %s cannot be read',
    async (_name, override) => {
      const identity = new TenantIdentity(kept(override), timers)
      const driver = fakeDriver()
      await expect(identity.ready(driver.driver)).resolves.toBe('unavailable')
    },
  )

  it.each([
    ['cookies', { load: async () => 'unavailable' as const }],
    ['storage', { loadStorage: async () => 'unavailable' as const }],
  ] satisfies readonly (readonly [string, Partial<TenantIdentityKeep>])[])(
    'answers unavailable when the keep %s is unavailable',
    async (_name, override) => {
      const identity = new TenantIdentity(kept(override), timers)
      const driver = fakeDriver()
      await expect(identity.ready(driver.driver)).resolves.toBe('unavailable')
    },
  )

  it('answers unavailable when the browser refuses the kept cookies', async () => {
    const identity = new TenantIdentity(kept(), timers)
    const driver = fakeDriver()
    driver.setImport(async () => {
      throw new Error('import refused')
    })
    await expect(identity.ready(driver.driver)).resolves.toBe('unavailable')
  })

  it('answers unavailable when the browser refuses the kept storage', async () => {
    const identity = new TenantIdentity(kept(), timers)
    const driver = fakeDriver()
    driver.setStorageImport(async () => {
      throw new Error('storage refused')
    })
    await expect(identity.ready(driver.driver)).resolves.toBe('unavailable')
  })

  it('hushes a pending quiet timer when keeping starts', async () => {
    const clock = quietTimers()
    const identity = new TenantIdentity(kept(), clock.timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    driver.cookiesChanged(TENANT_IDENTITY)
    expect(clock.items).toHaveLength(1)
    await identity.keep()
    expect(clock.items[0]?.cancelled).toBe(true)
  })

  it('exports nothing and reports nothing lost when keeping has nothing to export', async () => {
    const lost: string[] = []
    const keep = kept({
      lost: reason => {
        lost.push(reason)
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    await identity.keep()
    expect(driver.calls.exports).toBe(0)
    expect(lost).toEqual([])
  })

  it('stops putting cookies when the epoch changes during a put', async () => {
    const putDomains: string[] = []
    let entered: () => void = () => undefined
    const putEntered = new Promise<void>(resolve => {
      entered = resolve
    })
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const keep = kept({
      put: async domain => {
        putDomains.push(domain)
        if (domain === 'a.test') {
          entered()
          await gate
        }
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    driver.setExport(async () => [cookie('one', 'a.test'), cookie('two', 'b.test')])
    driver.cookiesChanged(TENANT_IDENTITY)
    const keeping = identity.keep()
    await putEntered
    identity.ended()
    release()
    await keeping
    expect(putDomains).toEqual(['a.test'])
  })

  it('removes every domain whose cookies are gone', async () => {
    const removed: string[] = []
    const keep = kept({
      load: async () =>
        new Map([
          ['a.test', [cookie('a', 'a.test')]],
          ['b.test', [cookie('b', 'b.test')]],
        ]),
      remove: async domain => {
        removed.push(domain)
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    driver.setExport(async () => [])
    driver.cookiesChanged(TENANT_IDENTITY)
    await identity.keep()
    expect(removed).toEqual(['a.test', 'b.test'])
  })

  it('stops removing domains when the epoch changes during a remove', async () => {
    const removed: string[] = []
    let entered: () => void = () => undefined
    const removeEntered = new Promise<void>(resolve => {
      entered = resolve
    })
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const keep = kept({
      load: async () =>
        new Map([
          ['a.test', [cookie('a', 'a.test')]],
          ['b.test', [cookie('b', 'b.test')]],
        ]),
      remove: async domain => {
        removed.push(domain)
        if (domain === 'a.test') {
          entered()
          await gate
        }
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    driver.setExport(async () => [])
    driver.cookiesChanged(TENANT_IDENTITY)
    const keeping = identity.keep()
    await removeEntered
    identity.ended()
    release()
    await keeping
    expect(removed).toEqual(['a.test'])
  })

  it('stops before putting storage when the epoch changes during its export', async () => {
    const putOrigins: string[] = []
    let entered: () => void = () => undefined
    const exportEntered = new Promise<void>(resolve => {
      entered = resolve
    })
    let release: (value: readonly BrowserStorageOrigin[]) => void = () => undefined
    const gate = new Promise<readonly BrowserStorageOrigin[]>(resolve => {
      release = resolve
    })
    const keep = kept({
      putStorage: async origin => {
        putOrigins.push(origin)
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    driver.setStorageExport(() => {
      entered()
      return gate
    })
    driver.storageChanged(TENANT_IDENTITY)
    const keeping = identity.keep()
    await exportEntered
    identity.ended()
    release([{ origin: 'https://b.test', items: { y: '2' } }])
    await keeping
    expect(putOrigins).toEqual([])
  })

  it('stops putting storage when the epoch changes during a put', async () => {
    const putOrigins: string[] = []
    let entered: () => void = () => undefined
    const putEntered = new Promise<void>(resolve => {
      entered = resolve
    })
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const keep = kept({
      putStorage: async origin => {
        putOrigins.push(origin)
        if (origin === 'https://b.test') {
          entered()
          await gate
        }
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    driver.setStorageExport(async () => [
      { origin: 'https://b.test', items: { y: '2' } },
      { origin: 'https://c.test', items: { z: '3' } },
    ])
    driver.storageChanged(TENANT_IDENTITY)
    const keeping = identity.keep()
    await putEntered
    identity.ended()
    release()
    await keeping
    expect(putOrigins).toEqual(['https://b.test'])
  })

  it('stops removing storage when the epoch changes during a remove', async () => {
    const removed: string[] = []
    let entered: () => void = () => undefined
    const removeEntered = new Promise<void>(resolve => {
      entered = resolve
    })
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const keep = kept({
      loadStorage: async () =>
        new Map([
          ['https://a.test', { x: '1' }],
          ['https://c.test', { z: '3' }],
        ]),
      markUsed: async () => {},
      unmarkUsed: async () => {},
      removeStorage: async origin => {
        removed.push(origin)
        if (origin === 'https://a.test') {
          entered()
          await gate
        }
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    driver.setStorageExport(async () => [])
    driver.storageChanged(TENANT_IDENTITY)
    const keeping = identity.keep()
    await removeEntered
    identity.ended()
    release()
    await keeping
    expect(removed).toEqual(['https://a.test'])
  })

  it('forgets a removed storage origin so the next keep does not remove it again', async () => {
    const removed: string[] = []
    const keep = kept({
      loadStorage: async () => new Map([['https://a.test', { x: '1' }]]),
      markUsed: async () => {},
      unmarkUsed: async () => {},
      removeStorage: async origin => {
        removed.push(origin)
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    driver.setStorageExport(async () => [])
    driver.storageChanged(TENANT_IDENTITY)
    await identity.keep()
    expect(removed).toEqual(['https://a.test'])
    driver.storageChanged(TENANT_IDENTITY)
    await identity.keep()
    expect(removed).toHaveLength(1)
  })

  it('answers unavailable and forgets nothing when clearing the keep fails', async () => {
    const keep = kept({
      clear: async () => {
        throw new Error('cannot clear')
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    await expect(identity.clear()).resolves.toBe('unavailable')
    expect(driver.calls.forgets).toBe(0)
  })

  it('clears the keep with no browser running', async () => {
    const identity = new TenantIdentity(kept(), timers)
    await expect(identity.clear()).resolves.toBe('cleared')
  })

  it('forgets the kept cache after a clear so the next keep writes the cookie again', async () => {
    const puts: string[] = []
    const keep = kept({
      load: async () => new Map([['site.test', [cookie('sid', 'site.test')]]]),
      put: async domain => {
        puts.push(domain)
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    expect(await identity.clear()).toBe('cleared')
    driver.setExport(async () => [cookie('sid', 'site.test')])
    driver.cookiesChanged(TENANT_IDENTITY)
    await identity.keep()
    expect(puts).toEqual(['site.test'])
  })

  it('keeps the kept cache when the clear it began is no longer the current epoch', async () => {
    const puts: string[] = []
    let clearCalls = 0
    let releaseFirst: (value: 'cleared' | 'unavailable') => void = () => undefined
    const firstClear = new Promise<'cleared' | 'unavailable'>(resolve => {
      releaseFirst = resolve
    })
    const keep = kept({
      load: async () => new Map([['site.test', [cookie('sid', 'site.test')]]]),
      put: async domain => {
        puts.push(domain)
      },
      clear: () => {
        clearCalls += 1
        return clearCalls === 1 ? firstClear : Promise.resolve('unavailable')
      },
    })
    const identity = new TenantIdentity(keep, timers)
    const driver = fakeDriver()
    expect(await identity.ready(driver.driver)).toBe('ready')
    const first = identity.clear()
    const second = identity.clear()
    await tick()
    releaseFirst('cleared')
    expect(await first).toBe('cleared')
    expect(await second).toBe('unavailable')
    driver.setExport(async () => [cookie('sid', 'site.test')])
    driver.cookiesChanged(TENANT_IDENTITY)
    await identity.keep()
    expect(puts).toEqual([])
  })
})
