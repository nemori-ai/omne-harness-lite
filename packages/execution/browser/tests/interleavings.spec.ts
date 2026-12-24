import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type BrowserCookie,
  type BrowserDriver,
  type TenantIdentityKeep,
  type Timers,
} from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  NO_SECRETS,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'
import type { PersonPage } from '../src/live.ts'
import { PageWatch } from '../src/page-watch.ts'
import { TENANT_IDENTITY, TenantIdentity } from '../src/tenant-identity.ts'

const tick = async () => {
  for (let turn = 0; turn < 8; turn += 1) await new Promise(resolve => setImmediate(resolve))
}

const cookie = (domain: string, value: string): BrowserCookie => ({
  name: 'sid',
  value,
  domain,
  hostOnly: true,
  path: '/',
  secure: false,
  httpOnly: false,
  sameSite: 'lax',
  expires: null,
})

function held<T>() {
  let give!: (value: T) => void
  const gate = new Promise<T>(resolve => (give = resolve))
  return { gate, give }
}

/** A browser whose shared login state is what was imported last, or signed in since. */
function browser() {
  let jar: readonly BrowserCookie[] = []
  let told: (identity: string) => void = () => {}
  let exporting: Promise<void> = Promise.resolve()
  const driver: BrowserDriver = {
    ended: new Promise(() => {}),
    open: () => Promise.reject(new Error('unused')),
    onOpened: () => undefined,
    forget: async () => void (jar = []),
    export: async () => {
      const now = jar
      await exporting
      return now
    },
    import: async (_identity, cookies) => void (jar = cookies),
    onCookies: listener => void (told = listener),
    exportStorage: async () => [],
    importStorage: async () => {},
    onStorage: () => undefined,
    stop: async () => {},
  }
  return {
    driver,
    jar: () => jar,
    signsIn(...cookies: readonly BrowserCookie[]) {
      jar = [...jar.filter(old => !cookies.some(each => each.domain === old.domain)), ...cookies]
      told(TENANT_IDENTITY)
    },
    signsOut(domain: string) {
      jar = jar.filter(each => each.domain !== domain)
      told(TENANT_IDENTITY)
    },
    holdExports(until: Promise<void>) {
      exporting = until
    },
  }
}

function keeping() {
  const kept = new Map<string, readonly BrowserCookie[]>()
  const used = new Set<string>()
  const state = { clears: true }
  const keep: TenantIdentityKeep = {
    load: async () => new Map(kept),
    put: async (domain, cookies) => void kept.set(domain, cookies),
    remove: async domain => void kept.delete(domain),
    loadStorage: async () => new Map(),
    putStorage: async () => {},
    removeStorage: async () => {},
    markUsed: async site => void used.add(site),
    unmarkUsed: async site => void used.delete(site),
    clear: async () => {
      if (!state.clears) return 'unavailable'
      kept.clear()
      return 'cleared'
    },
    lost: () => {},
  }
  return { keep, kept, used, state }
}

const never: Timers = { after: () => () => {} }

describe('the kept login state while something else happens', () => {
  it('marks a site the person used while an earlier change was being written', async () => {
    const { keep, used } = keeping()
    const { driver, signsIn, holdExports } = browser()
    let at: readonly string[] = ['https://first.test/']
    const identity = new TenantIdentity(keep, never, { attended: async () => at, kept: () => {} })
    await identity.ready(driver)
    signsIn(cookie('first.test', 'a'))
    const export_ = held<void>()
    holdExports(export_.gate)
    const writing = identity.keep()
    await tick()
    at = ['https://second.test/']
    signsIn(cookie('second.test', 'b'))
    await tick()
    export_.give()
    await writing
    at = []
    await identity.keep()
    expect([...used].sort()).toEqual(['first.test', 'second.test'])
  })

  it('keeps what is signed in now when the login state could not be cleared', async () => {
    const { keep, kept, state } = keeping()
    kept.set('site.test', [cookie('site.test', 'old')])
    const { driver, signsIn, jar } = browser()
    const identity = new TenantIdentity(keep, never)
    await identity.ready(driver)
    signsIn(cookie('site.test', 'new'))
    state.clears = false
    expect(await identity.clear()).toBe('unavailable')
    expect(await identity.ready(driver)).toBe('ready')
    expect(jar().map(({ value }) => value)).toEqual(['new'])
    await identity.keep()
    expect(kept.get('site.test')?.map(({ value }) => value)).toEqual(['new'])
  })

  it('still writes what a clear that failed interrupted, however often it was tried', async () => {
    const { keep, kept, state } = keeping()
    const { driver, signsIn, holdExports } = browser()
    const identity = new TenantIdentity(keep, never)
    await identity.ready(driver)
    signsIn(cookie('site.test', 'new'))
    const export_ = held<void>()
    holdExports(export_.gate)
    const writing = identity.keep()
    await tick()
    state.clears = false
    const clearing = [identity.clear(), identity.clear()]
    export_.give()
    await writing
    expect(await Promise.all(clearing)).toEqual(['unavailable', 'unavailable'])
    expect(kept.size).toBe(0)
    await identity.keep()
    expect(kept.get('site.test')?.map(({ value }) => value)).toEqual(['new'])
  })
})

describe('what is kept of the login state', () => {
  it('is told once when something was kept or removed, and not when nothing changed', async () => {
    const { keep } = keeping()
    const { driver, signsIn, signsOut } = browser()
    const told = vi.fn()
    const identity = new TenantIdentity(keep, never, { attended: async () => [], kept: told })
    await identity.ready(driver)
    signsIn(cookie('site.test', 'a'))
    await identity.keep()
    expect(told).toHaveBeenCalledTimes(1)
    signsIn(cookie('site.test', 'a'))
    await identity.keep()
    expect(told).toHaveBeenCalledTimes(1)
    signsOut('site.test')
    await identity.keep()
    expect(told).toHaveBeenCalledTimes(2)
  })

  it('leaves the mark of a site while another entry of that site is still kept', async () => {
    const { keep, used } = keeping()
    const { driver, signsIn, signsOut } = browser()
    const at = async () => ['https://a.site.test/']
    const identity = new TenantIdentity(keep, never, { attended: at, kept: () => {} })
    await identity.ready(driver)
    signsIn(cookie('a.site.test', 'a'), cookie('b.site.test', 'b'))
    await identity.keep()
    expect([...used]).toEqual(['site.test'])
    signsOut('b.site.test')
    await identity.keep()
    expect([...used]).toEqual(['site.test'])
    signsOut('a.site.test')
    await identity.keep()
    expect([...used]).toEqual([])
  })

  it('is written by itself after a clear that failed, only when something waits', async () => {
    const { keep, state } = keeping()
    const { driver, signsIn } = browser()
    const after = vi.fn(() => () => {})
    const identity = new TenantIdentity(keep, { after })
    await identity.ready(driver)
    state.clears = false
    await identity.clear()
    expect(after).not.toHaveBeenCalled()
    signsIn(cookie('site.test', 'a'))
    await tick()
    after.mockClear()
    await identity.clear()
    expect(after).toHaveBeenCalledTimes(1)
  })

  it('does not mark after a clear a site used only before it', async () => {
    const { keep, used } = keeping()
    const { driver, signsIn } = browser()
    let at: readonly string[] = ['https://site.test/']
    const identity = new TenantIdentity(keep, never, { attended: async () => at, kept: () => {} })
    await identity.ready(driver)
    signsIn(cookie('site.test', 'a'))
    await tick()
    await identity.clear()
    at = []
    signsIn(cookie('site.test', 'b'))
    await identity.ready(driver)
    signsIn(cookie('site.test', 'c'))
    await identity.keep()
    expect([...used]).toEqual([])
  })
})

describe('one who watches and leaves before the first sight', () => {
  it('does not count as watching any more', async () => {
    const page = {
      watch: async () => {},
      unwatch: vi.fn(async () => {}),
      resize: async () => {},
      seen: () => {},
    } as unknown as PersonPage
    const left = vi.fn()
    const watch = new PageWatch(page, left)
    const leaving = new AbortController()
    const sights = watch.watch({ width: 10, height: 10, pixels: 10 } as never, leaving.signal)
    leaving.abort()
    await sights.return('closed')
    expect(watch.watched).toBe(false)
    expect(left).toHaveBeenCalledTimes(1)
    expect(page.unwatch).toHaveBeenCalledTimes(1)
  })
})

describe('a tab whose card is being closed because nobody came', () => {
  afterEach(() => void vi.useRealTimers())

  it('stays with the person who presses take over meanwhile', async () => {
    const fake = createFakeBrowserBackend()
    const instance = createBrowserInstance({
      tenantIdentity: NO_TENANT_IDENTITY,
      backend: fake.backend,
      lease: fake.lease,
      policy: DEFAULT_BROWSER_POLICY,
      clock: () => '2026-12-24T00:00:00.000Z',
      incarnation: 'race',
      secrets: NO_SECRETS,
    })
    const opened = await instance.open('a', {
      tab: null,
      destination: { url: `${FAKE_SITE_ORIGIN}/form` },
    })
    if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
    const { tab } = opened.value
    const card = held<boolean>()
    instance.person.onLapse(() => card.gate)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] })
    await instance.give('a', { tab, token: 'card', returnAfterMs: 60_000 })
    await vi.advanceTimersByTimeAsync(60_000)
    await instance.person.take(tab, 60_000)
    card.give(true)
    await tick()
    const now = (await instance.list()).find(each => each.tab === tab)
    expect(now?.hold).toMatchObject({ holder: 'person', operating: true })
  })
})

describe('a scope released while room is made for its tab', () => {
  it('gets no page any more', async () => {
    const fake = createFakeBrowserBackend()
    const instance = createBrowserInstance({
      tenantIdentity: NO_TENANT_IDENTITY,
      backend: {
        async start(input) {
          const driver = await fake.backend.start(input)
          if ('unavailable' in driver) return driver
          const open: typeof driver.open = async (identity, gate) => {
            opens.push(identity)
            const page = await driver.open(identity, gate)
            return new Proxy(page, {
              get: (target, name) => {
                const value: unknown =
                  name === 'close'
                    ? async () => {
                        await closing.gate
                        await target.close()
                      }
                    : Reflect.get(target, name, target)
                return typeof value === 'function' ? value.bind(target) : value
              },
            })
          }
          return new Proxy(driver, {
            get: (target, name) => {
              const value: unknown = name === 'open' ? open : Reflect.get(target, name, target)
              return typeof value === 'function' ? value.bind(target) : value
            },
          })
        },
      },
      lease: fake.lease,
      policy: { ...DEFAULT_BROWSER_POLICY, tabsPerTenant: 1, tabIdleMs: 0 },
      timers: never,
      clock: () => '2026-12-24T00:00:00.000Z',
      incarnation: 'race',
      secrets: NO_SECRETS,
    })
    const opens: string[] = []
    const closing = held<void>()
    const url = `${FAKE_SITE_ORIGIN}/form`
    await instance.open('a', { tab: null, destination: { url } })
    const late = instance.open('b', { tab: null, destination: { url } })
    await tick()
    await instance.release('b')
    closing.give()
    expect(await late).toMatchObject({ kind: 'rejected', reason: 'closed' })
    expect(opens).toEqual(['session:a'])
  })
})

describe('reading a long page that changes while it is read', () => {
  it('goes on with the text the first part came from', async () => {
    const fake = createFakeBrowserBackend()
    const texts = ['aaaa1111bbbb', 'NEW aaaa1111bbbb']
    const instance = createBrowserInstance({
      tenantIdentity: NO_TENANT_IDENTITY,
      backend: {
        async start(input) {
          const driver = await fake.backend.start(input)
          if ('unavailable' in driver) return driver
          const open: typeof driver.open = async (identity, gate) => {
            const page = await driver.open(identity, gate)
            page.text = async () => (texts.length > 1 ? texts.shift() : texts[0]) as string
            return page
          }
          return new Proxy(driver, {
            get: (target, name) => {
              const value: unknown = name === 'open' ? open : Reflect.get(target, name, target)
              return typeof value === 'function' ? value.bind(target) : value
            },
          })
        },
      },
      lease: fake.lease,
      policy: DEFAULT_BROWSER_POLICY,
      timers: never,
      clock: () => '2026-12-24T00:00:00.000Z',
      incarnation: 'read',
      secrets: NO_SECRETS,
    })
    const url = `${FAKE_SITE_ORIGIN}/form`
    const opened = await instance.open('a', { tab: null, destination: { url } })
    if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
    const { tab } = opened.value
    const part = async (cursor: string | null) => {
      const read = await instance.read('a', { tab, what: 'text', scope: null, cursor, limit: 4 })
      if (read.kind !== 'done') throw new Error(JSON.stringify(read))
      return read.value
    }
    const first = await part(null)
    const second = await part(first.cursor)
    const third = await part(second.cursor)
    expect([first, second, third].map(({ content }) => content)).toEqual(['aaaa', '1111', 'bbbb'])
    expect(third.cursor).toBeNull()
    expect((await part(null)).content).toBe('NEW ')
  })
})
