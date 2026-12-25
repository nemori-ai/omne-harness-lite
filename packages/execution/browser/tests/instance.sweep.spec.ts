import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type BrowserBackend,
  type BrowserPolicy,
  type DriverPage,
  type ProcessLease,
  type ScopeKey,
  type Timers,
} from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  NO_SECRETS,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

// The sweep delay is read off the clock: a frozen clock makes it exactly the idle limit.
beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(1_000_000)
})
afterEach(() => {
  vi.restoreAllMocks()
})

type TimerItem = { ms: number; run: () => void; cancelled: boolean; due: number }

function recordingTimers() {
  const items: TimerItem[] = []
  const timers: Timers = {
    after(ms, run) {
      const item = { ms, run, cancelled: false, due: Date.now() + ms }
      items.push(item)
      return () => {
        item.cancelled = true
      }
    },
  }
  return { timers, items, active: () => items.filter(each => !each.cancelled) }
}

function fakeTimers() {
  const due = new Set<() => void>()
  return {
    timers: {
      after(_ms, run) {
        due.add(run)
        return () => {
          due.delete(run)
        }
      },
    } satisfies Timers,
    fire() {
      const now = [...due]
      due.clear()
      for (const run of now) run()
    },
  }
}

const settle = async () => {
  for (let turn = 0; turn < 12; turn += 1) await new Promise(resolve => setImmediate(resolve))
}

function sweepWorld(
  options: {
    policy?: Partial<BrowserPolicy>
    timers?: Timers
    backend?: BrowserBackend
    lease?: ProcessLease
  } = {},
) {
  const fake = createFakeBrowserBackend()
  const instance = createBrowserInstance({
    tenantIdentity: NO_TENANT_IDENTITY,
    backend: options.backend ?? fake.backend,
    lease: options.lease ?? fake.lease,
    policy: {
      ...DEFAULT_BROWSER_POLICY,
      tabIdleMs: 1_000,
      idleStopMs: 5_000,
      ...options.policy,
    },
    clock: () => '2026-12-22T00:00:00.000Z',
    incarnation: 'first',
    secrets: NO_SECRETS,
    ...(options.timers === undefined ? {} : { timers: options.timers }),
  })
  const open = (scope: string, path = '/form') =>
    instance.open(scope, { tab: null, destination: { url: `${FAKE_SITE_ORIGIN}${path}` } })
  return { fake, instance, open }
}

function heldGoBackend(backend: BrowserBackend) {
  let started: () => void = () => undefined
  const began = new Promise<void>(resolve => {
    started = resolve
  })
  let release: () => void = () => undefined
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const wrapped: BrowserBackend = {
    async start(input) {
      const driver = await backend.start(input)
      if ('unavailable' in driver) return driver
      return new Proxy(driver, {
        get(target, prop) {
          if (prop === 'open') {
            return async (identity: ScopeKey, passes: () => boolean) => {
              const page = await target.open(identity, passes)
              return new Proxy(page, {
                get(pageTarget, pageProp) {
                  if (pageProp === 'go') {
                    return async (destination: Parameters<DriverPage['go']>[0]) => {
                      started()
                      await gate
                      return pageTarget.go(destination)
                    }
                  }
                  const value = Reflect.get(pageTarget, pageProp, pageTarget)
                  return typeof value === 'function' ? value.bind(pageTarget) : value
                },
              })
            }
          }
          const value = Reflect.get(target, prop, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
  return { backend: wrapped, began, release: () => release() }
}

function heldOpenBackend(backend: BrowserBackend, heldIdentity: ScopeKey) {
  let started: () => void = () => undefined
  const began = new Promise<void>(resolve => {
    started = resolve
  })
  let release: () => void = () => undefined
  const gate = new Promise<void>(resolve => {
    release = resolve
  })
  const wrapped: BrowserBackend = {
    async start(input) {
      const driver = await backend.start(input)
      if ('unavailable' in driver) return driver
      return new Proxy(driver, {
        get(target, prop) {
          if (prop === 'open') {
            return async (identity: ScopeKey, passes: () => boolean) => {
              const page = await target.open(identity, passes)
              if (identity === heldIdentity) {
                started()
                await gate
              }
              return page
            }
          }
          const value = Reflect.get(target, prop, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    },
  }
  return { backend: wrapped, began, release: () => release() }
}

describe('the idle sweep timer', () => {
  it('schedules the idle sweep as soon as a tab is opened, before its page finishes navigating', async () => {
    const timers = recordingTimers()
    const fake = createFakeBrowserBackend()
    const held = heldGoBackend(fake.backend)
    const { open } = sweepWorld({ timers: timers.timers, backend: held.backend, lease: fake.lease })
    const pending = open('a')
    await held.began
    expect(timers.active().some(each => each.ms === 1_000)).toBe(true)
    held.release()
    expect(await pending).toMatchObject({ kind: 'done' })
  })

  it('cancels the idle sweep when the browser process ends', async () => {
    const timers = recordingTimers()
    const { fake, open } = sweepWorld({ timers: timers.timers })
    expect(await open('a')).toMatchObject({ kind: 'done' })
    const sweep = timers.active().find(each => each.ms === 1_000)
    expect(sweep).toBeDefined()
    fake.crash()
    await settle()
    expect(sweep?.cancelled).toBe(true)
  })

  it('cancels the idle sweep when the last tab is given to the person', async () => {
    const timers = recordingTimers()
    const { instance, open } = sweepWorld({ timers: timers.timers })
    const page = await open('a')
    if (page.kind !== 'done') throw new Error(JSON.stringify(page))
    const sweep = timers.active().find(each => each.ms === 1_000)
    expect(sweep).toBeDefined()
    await instance.give('a', { tab: page.value.tab, token: 't1', returnAfterMs: null })
    expect(sweep?.cancelled).toBe(true)
  })

  it('cancels the idle sweep when the scope is released', async () => {
    const timers = recordingTimers()
    const { instance, open } = sweepWorld({ timers: timers.timers })
    const page = await open('a')
    if (page.kind !== 'done') throw new Error(JSON.stringify(page))
    const sweep = timers.active().find(each => each.ms === 1_000)
    expect(sweep).toBeDefined()
    await instance.release('a')
    expect(sweep?.cancelled).toBe(true)
  })

  it('keeps the earlier sweep timer when the deadline is unchanged', async () => {
    let now = 1_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      const timers = recordingTimers()
      const { instance, open } = sweepWorld({ timers: timers.timers })
      const page = await open('a')
      if (page.kind !== 'done') throw new Error(JSON.stringify(page))
      const first = timers.active().find(each => each.ms === 1_000)
      expect(first).toBeDefined()
      await instance.read('a', { tab: page.value.tab, what: 'text', scope: null, cursor: null })
      expect(first?.cancelled).toBe(false)
      expect(timers.active().filter(each => each.ms === 1_000)).toEqual([first])
    } finally {
      spy.mockRestore()
    }
  })

  it('reschedules earlier and cancels the old timer when the wall clock moves back', async () => {
    let now = 1_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      const timers = recordingTimers()
      const { instance, open } = sweepWorld({ timers: timers.timers })
      const page = await open('a')
      if (page.kind !== 'done') throw new Error(JSON.stringify(page))
      const first = timers.active().find(each => each.ms === 1_000)
      expect(first?.due).toBe(1_001_000)
      now = 999_000
      await instance.read('a', { tab: page.value.tab, what: 'text', scope: null, cursor: null })
      expect(first?.cancelled).toBe(true)
      const next = timers.active().find(each => each !== first && each.ms === 1_000)
      expect(next?.due).toBe(1_000_000)
    } finally {
      spy.mockRestore()
    }
  })

  it('cancels the sweep and schedules nothing once no tab is left', async () => {
    const timers = recordingTimers()
    const { instance, open } = sweepWorld({ timers: timers.timers })
    const page = await open('a')
    if (page.kind !== 'done') throw new Error(JSON.stringify(page))
    const first = timers.active().find(each => each.ms === 1_000)
    expect(first).toBeDefined()
    await instance.release('a')
    expect(first?.cancelled).toBe(true)
    expect(timers.active().filter(each => each.ms !== 5_000)).toEqual([])
  })
})

describe('reclaiming idle tabs', () => {
  it('closes the page of an idle tab when the sweep fires', async () => {
    let now = 2_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      const timers = fakeTimers()
      const { fake, instance, open } = sweepWorld({ timers: timers.timers })
      const page = await open('a')
      if (page.kind !== 'done') throw new Error(JSON.stringify(page))
      now += 1_500
      timers.fire()
      await settle()
      expect(
        await instance.read('a', { tab: page.value.tab, what: 'text', scope: null, cursor: null }),
      ).toMatchObject({ kind: 'rejected', reason: 'notFound' })
      expect(fake.observe().openPages).toEqual([])
    } finally {
      spy.mockRestore()
    }
  })

  it('tells listeners nothing changed when a sweep finds no idle tab', async () => {
    const timers = fakeTimers()
    const { instance, open } = sweepWorld({ timers: timers.timers, policy: { tabsPerTenant: 1 } })
    await open('a')
    let heard = 0
    instance.onChange(() => {
      heard += 1
    })
    const answer = await open('b')
    expect(answer).toMatchObject({ kind: 'rejected', reason: 'capacity' })
    expect(heard).toBe(0)
  })

  it('tells listeners when a sweep closes an idle tab', async () => {
    let now = 3_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      const timers = fakeTimers()
      const { instance, open } = sweepWorld({ timers: timers.timers })
      const page = await open('a')
      if (page.kind !== 'done') throw new Error(JSON.stringify(page))
      let heard = 0
      instance.onChange(() => {
        heard += 1
      })
      now += 1_500
      timers.fire()
      await settle()
      expect(heard).toBeGreaterThan(0)
      expect(
        await instance.read('a', {
          tab: page.value.tab,
          what: 'text',
          scope: null,
          cursor: null,
        }),
      ).toMatchObject({ kind: 'rejected', reason: 'notFound' })
    } finally {
      spy.mockRestore()
    }
  })

  it('stops the idle browser process after the sweep closes its last tab', async () => {
    let now = 4_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      const timers = fakeTimers()
      const { fake, open } = sweepWorld({ timers: timers.timers })
      await open('a')
      now += 1_500
      timers.fire()
      await settle()
      timers.fire()
      await settle()
      expect(fake.observe().live).toBe(0)
    } finally {
      spy.mockRestore()
    }
  })

  it('does not reclaim an idle tab when a tab opens below capacity', async () => {
    let now = 5_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      const timers = fakeTimers()
      const { instance, open } = sweepWorld({
        timers: timers.timers,
        policy: { tabsPerTenant: 3 },
      })
      const first = await open('a')
      if (first.kind !== 'done') throw new Error(JSON.stringify(first))
      now += 1_500
      const second = await open('b')
      expect(second).toMatchObject({ kind: 'done' })
      expect(await instance.tabs('a', { close: null })).toMatchObject({
        kind: 'done',
        value: [{ tab: first.value.tab }],
      })
    } finally {
      spy.mockRestore()
    }
  })

  it('counts pending opens toward capacity when reclaiming idle tabs', async () => {
    let now = 6_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      const timers = fakeTimers()
      const fake = createFakeBrowserBackend()
      const held = heldOpenBackend(fake.backend, 'session:b')
      const { instance, open } = sweepWorld({
        timers: timers.timers,
        backend: held.backend,
        lease: fake.lease,
        policy: { tabsPerTenant: 2 },
      })
      expect(await open('a')).toMatchObject({ kind: 'done' })
      const pendingB = open('b')
      await held.began
      now += 1_500
      const c = await open('c')
      expect(c).toMatchObject({ kind: 'done' })
      expect(await instance.tabs('a', { close: null })).toMatchObject({
        kind: 'done',
        value: [],
      })
      held.release()
      expect(await pendingB).toMatchObject({ kind: 'done' })
    } finally {
      spy.mockRestore()
    }
  })
})
