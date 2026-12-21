import { describe, expect, it } from 'vitest'
import type {
  BrowserCookie,
  BrowserDriver,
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
  let exported: () => Promise<readonly BrowserCookie[]> = async () => []
  let imported: () => Promise<void> = async () => {}
  const calls = { imports: 0, exports: 0, forgets: 0 }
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
    stop: async () => {},
  }
  return {
    driver,
    calls,
    cookiesChanged: (identity: string) => listener?.(identity),
    setExport: (next: () => Promise<readonly BrowserCookie[]>) => {
      exported = next
    },
    setImport: (next: () => Promise<void>) => {
      imported = next
    },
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
})
