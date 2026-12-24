import { describe, expect, it } from 'vitest'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  QUIET_MS,
  type BrowserCookie,
  type Timers,
} from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  memoryTenantIdentity,
  NO_SECRETS,
} from '@omne-harness/browser/testing'

const cookie = (name: string, domain: string, value = 'v'): BrowserCookie => ({
  name,
  value,
  domain,
  hostOnly: true,
  path: '/',
  secure: false,
  httpOnly: false,
  sameSite: 'lax',
  expires: null,
})

/** Timers that run only when the test says the time has passed. */
function manualTimers() {
  let due: { ms: number; run: () => void; live: boolean }[] = []
  const timers: Timers = {
    after(ms, run) {
      const timer = { ms, run, live: true }
      due.push(timer)
      return () => {
        timer.live = false
      }
    },
  }
  return {
    timers,
    waiting: (ms: number) => due.filter(each => each.live && each.ms === ms).length,
    pass(ms: number) {
      const now = due.filter(each => each.live && each.ms === ms)
      due = due.filter(each => each.live && each.ms !== ms)
      for (const each of now) each.run()
    },
  }
}

const settled = async () => {
  for (let turn = 0; turn < 20; turn += 1) await new Promise(resolve => setImmediate(resolve))
}

function world() {
  const fake = createFakeBrowserBackend()
  const kept = memoryTenantIdentity()
  const clock = manualTimers()
  const instance = createBrowserInstance({
    backend: fake.backend,
    lease: fake.lease,
    policy: DEFAULT_BROWSER_POLICY,
    timers: clock.timers,
    clock: () => '2026-12-18T00:00:00.000Z',
    incarnation: 'identity',
    secrets: NO_SECRETS,
    tenantIdentity: kept.keep,
  })
  const open = (scope: string, identity?: 'session' | 'tenant') =>
    instance.open(scope, {
      tab: null,
      destination: { url: `${FAKE_SITE_ORIGIN}/form` },
      ...(identity === undefined ? {} : { identity }),
    })
  return { fake, kept, clock, instance, open }
}

describe('whose login state a tab opens with', () => {
  it('is its own session’s unless asked, and two sessions do not see each other’s', async () => {
    const w = world()
    expect(await w.open('a')).toMatchObject({ kind: 'done' })
    expect(await w.open('b', 'session')).toMatchObject({ kind: 'done' })
    w.fake.setCookies('session:a', [cookie('sid', 'site.test')])
    expect(w.fake.cookiesOf('session:b')).toEqual([])
    expect(w.fake.observe().openPages).toEqual(['session:a', 'session:b'])
    w.clock.pass(QUIET_MS)
    await settled()
    expect(w.kept.entries.size).toBe(0)
  })

  it('brings what the tenant kept into the browser before its first tab, and shares it across sessions', async () => {
    const w = world()
    w.kept.entries.set('site.test', [cookie('sid', 'site.test', 'kept')])
    expect(await w.open('a', 'tenant')).toMatchObject({ kind: 'done' })
    expect(await w.open('b', 'tenant')).toMatchObject({ kind: 'done' })
    expect(w.fake.cookiesOf('tenant')).toEqual([cookie('sid', 'site.test', 'kept')])
    expect(w.fake.observe().openPages).toEqual(['tenant', 'tenant'])
  })

  it('opens no tab in the tenant’s login state while it cannot be read, and opens one once it can', async () => {
    const w = world()
    w.kept.state.reachable = false
    expect(await w.open('a', 'tenant')).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
    expect(w.fake.observe().openPages).toEqual([])
    w.kept.state.reachable = true
    expect(await w.open('a', 'tenant')).toMatchObject({ kind: 'done' })
  })

  it('leaves a tab already open with the login state it was opened with', async () => {
    const w = world()
    await w.open('a', 'session')
    await w.open('a', 'tenant')
    expect(w.fake.observe().openPages).toEqual(['session:a', 'tenant'])
  })
})

describe('keeping the tenant’s login state', () => {
  it('keeps the domains that changed once the changes are quiet, one entry per domain', async () => {
    const w = world()
    w.kept.entries.set('old.test', [cookie('a', 'old.test')])
    await w.open('a', 'tenant')
    w.fake.setCookies('tenant', [cookie('a', 'old.test'), cookie('sid', 'site.test')])
    w.fake.setCookies('tenant', [cookie('a', 'old.test'), cookie('sid', 'site.test', 'v2')])
    await settled()
    expect(w.kept.entries.get('site.test')).toBeUndefined()
    w.clock.pass(QUIET_MS)
    await settled()
    expect(w.kept.entries.get('site.test')).toEqual([cookie('sid', 'site.test', 'v2')])
    expect(w.kept.state.writes).toBe(1)
  })

  it('removes the entry of a domain that has no cookie left', async () => {
    const w = world()
    w.kept.entries.set('gone.test', [cookie('a', 'gone.test')])
    await w.open('a', 'tenant')
    w.fake.setCookies('tenant', [])
    w.clock.pass(QUIET_MS)
    await settled()
    expect([...w.kept.entries.keys()]).toEqual([])
  })

  it('keeps what changed before the browser stops, and stops even when keeping fails', async () => {
    const w = world()
    await w.open('a', 'tenant')
    w.fake.setCookies('tenant', [cookie('sid', 'site.test')])
    await w.instance.stop()
    expect(w.kept.entries.get('site.test')).toEqual([cookie('sid', 'site.test')])
    const v = world()
    await v.open('a', 'tenant')
    v.fake.setCookies('tenant', [cookie('sid', 'site.test')])
    v.fake.failExports(true)
    await v.instance.stop()
    expect(v.fake.observe().live).toBe(0)
    expect(v.kept.state.lost).toHaveLength(1)
  })

  it('is logged in again after the browser process ended, from what was kept', async () => {
    const w = world()
    await w.open('a', 'tenant')
    w.fake.setCookies('tenant', [cookie('sid', 'site.test')])
    w.clock.pass(QUIET_MS)
    await settled()
    w.fake.crash()
    await settled()
    expect(await w.open('a', 'tenant')).toMatchObject({ kind: 'done' })
    expect(w.fake.cookiesOf('tenant')).toEqual([cookie('sid', 'site.test')])
  })

  it('brings back whole cookies after keeping stopped halfway, and keeps the rest at the next turn', async () => {
    const w = world()
    w.kept.entries.set('one.test', [cookie('a', 'one.test', 'old')])
    w.kept.entries.set('two.test', [cookie('b', 'two.test', 'old')])
    await w.open('a', 'tenant')
    w.fake.setCookies('tenant', [cookie('a', 'one.test', 'new'), cookie('b', 'two.test', 'new')])
    w.kept.state.writesLeft = 1
    w.clock.pass(QUIET_MS)
    await settled()
    const loaded = await w.kept.keep.load()
    expect(loaded).toEqual(
      new Map([
        ['one.test', [cookie('a', 'one.test', 'new')]],
        ['two.test', [cookie('b', 'two.test', 'old')]],
      ]),
    )
    expect(w.kept.state.lost).toHaveLength(1)
    w.kept.state.writesLeft = Infinity
    await w.instance.stop()
    expect(w.kept.entries.get('two.test')).toEqual([cookie('b', 'two.test', 'new')])
  })
})

describe('clearing and releasing', () => {
  it('clears every kept entry and the login state in the running browser', async () => {
    const w = world()
    w.kept.entries.set('site.test', [cookie('sid', 'site.test')])
    await w.open('a', 'tenant')
    expect(await w.instance.clearTenantIdentity()).toBe('cleared')
    expect(w.kept.entries.size).toBe(0)
    expect(w.fake.cookiesOf('tenant')).toEqual([])
    w.kept.state.reachable = false
    expect(await w.instance.clearTenantIdentity()).toBe('unavailable')
  })

  it('does not keep again what a clear removed while a change was waiting', async () => {
    const w = world()
    await w.open('a', 'tenant')
    const others = w.clock.waiting(QUIET_MS)
    w.fake.setCookies('tenant', [cookie('sid', 'site.test')])
    expect(w.clock.waiting(QUIET_MS)).toBe(others + 1)
    expect(await w.instance.clearTenantIdentity()).toBe('cleared')
    expect(w.clock.waiting(QUIET_MS)).toBe(others)
    w.clock.pass(QUIET_MS)
    await settled()
    expect(w.kept.entries.size).toBe(0)
  })

  it('takes a session’s login state with its scope and leaves the tenant’s', async () => {
    const w = world()
    await w.open('a', 'session')
    await w.open('a', 'tenant')
    w.fake.setCookies('session:a', [cookie('s', 'site.test')])
    w.fake.setCookies('tenant', [cookie('t', 'site.test')])
    await w.instance.release('a')
    expect(w.fake.cookiesOf('session:a')).toEqual([])
    expect(w.fake.cookiesOf('tenant')).toEqual([cookie('t', 'site.test')])
  })
})

describe('the sites somebody was on when the shared login state changed', () => {
  const HERE = new URL(FAKE_SITE_ORIGIN).hostname
  const change = async (w: ReturnType<typeof world>, value: string) => {
    w.fake.setCookies('tenant', [cookie('sid', HERE, value), cookie('ad', 'ads.test', value)])
    await settled()
  }
  const passed = async (w: ReturnType<typeof world>) => {
    w.clock.pass(QUIET_MS)
    await settled()
  }
  const shared = async (w: ReturnType<typeof world>) => {
    const opened = await w.open('a', 'tenant')
    if (opened.kind !== 'done') throw new Error(JSON.stringify(opened))
    return opened.value.tab
  }

  it('are marked when a person has the page, even one given back before the change is kept, and not the other sites that changed', async () => {
    const w = world()
    const tab = await shared(w)
    await change(w, 'by the agent')
    await passed(w)
    expect([...w.kept.entries.keys()].sort()).toEqual(['ads.test', HERE])
    expect([...w.kept.used]).toEqual([])
    await w.instance.give('a', { tab, token: 'k', returnAfterMs: null })
    await change(w, 'by the person')
    await w.instance.takeBack('a', { tab, token: 'k', answered: true })
    await passed(w)
    expect([...w.kept.used]).toEqual([HERE])
  })

  it('are not marked by a person on a page of the session’s own login state', async () => {
    const w = world()
    await shared(w)
    const own = await w.open('b', 'session')
    if (own.kind !== 'done') throw new Error(JSON.stringify(own))
    await w.instance.give('b', { tab: own.value.tab, token: 'k', returnAfterMs: null })
    await change(w, 'elsewhere')
    await passed(w)
    expect([...w.kept.used]).toEqual([])
  })

  it('lose their mark once nothing of them is kept, and all of them with a clear; who listens is told what was kept', async () => {
    const w = world()
    const tab = await shared(w)
    let told = 0
    w.instance.onChange(() => (told += 1))
    await w.instance.give('a', { tab, token: 'k', returnAfterMs: null })
    await change(w, 'in')
    const before = told
    await passed(w)
    expect(told).toBeGreaterThan(before)
    w.fake.setCookies('tenant', [cookie('ad', 'ads.test', 'in')])
    await settled()
    await passed(w)
    expect([...w.kept.used]).toEqual([])
    await change(w, 'again')
    await passed(w)
    expect([...w.kept.used]).toEqual([HERE])
    await w.instance.clearTenantIdentity()
    expect([...w.kept.used]).toEqual([])
  })
})
