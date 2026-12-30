import { PASSWORD_MASK } from '@omne-harness/browser-contract'
import { describe, expect, it, vi } from 'vitest'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type BrowserBackend,
  type BrowserPolicy,
  type DriverPage,
  type ProcessLease,
  type ScopeKey,
  type TreeNode,
  type Timers,
} from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SILENT_ORIGIN,
  FAKE_SITE_ORIGIN,
  NO_SECRETS,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

type Parts = {
  readonly timers?: Timers
  readonly lease?: ProcessLease
  readonly backend?: BrowserBackend
}

function world(policy: Partial<BrowserPolicy> = {}, incarnation = 'first', parts: Parts = {}) {
  const fake = createFakeBrowserBackend()
  const instance = createBrowserInstance({
    tenantIdentity: NO_TENANT_IDENTITY,
    backend: parts.backend ?? fake.backend,
    lease: parts.lease ?? fake.lease,
    policy: { ...DEFAULT_BROWSER_POLICY, ...policy },
    clock: () => '2026-12-15T00:00:00.000Z',
    incarnation,
    secrets: NO_SECRETS,
    ...(parts.timers === undefined ? {} : { timers: parts.timers }),
  })
  const open = async (scope: string, path = '/form') => {
    const answer = await instance.open(scope, {
      tab: null,
      destination: { url: `${FAKE_SITE_ORIGIN}${path}` },
    })
    if (answer.kind !== 'done') throw new Error(`open answered ${JSON.stringify(answer)}`)
    return answer.value
  }
  return { fake, instance, open }
}

it('says that an address did not open: a new tab then has nothing on it, one with a page keeps that page', async () => {
  const { instance, open } = world()
  const destination = { url: `${FAKE_SILENT_ORIGIN}/` }
  const fresh = await instance.open('a', { tab: null, destination })
  expect(fresh).toMatchObject({
    kind: 'done',
    value: { title: '', outline: [], events: [{ kind: 'not-opened' }] },
  })
  const page = await open('a')
  const { events: _none, ...before } = page
  expect(await instance.open('a', { tab: page.tab, destination })).toMatchObject({
    kind: 'done',
    value: { ...before, events: [{ kind: 'not-opened' }] },
  })
  // It is said once, and the tab that has nothing on it can still be sent elsewhere.
  if (fresh.kind !== 'done') throw new Error('not opened')
  const url = `${FAKE_SITE_ORIGIN}/form`
  const later = await instance.open('a', { tab: fresh.value.tab, destination: { url } })
  expect(later).toMatchObject({ kind: 'done', value: { url, events: [] } })
})

it('says it does not know only where it does not: a page that may have opened, or one that opened and is not read', async () => {
  const { backend } = createFakeBrowserBackend()
  const pages: DriverPage[] = []
  const { instance, open } = world({}, 'first', {
    backend: {
      async start(input) {
        const driver = await backend.start(input)
        if ('unavailable' in driver) return driver
        const opened = driver.open.bind(driver)
        driver.open = async (...asked) => {
          const page = await opened(...asked)
          pages.push(page)
          return page
        }
        return driver
      },
    },
  })
  const { tab } = await open('a')
  const page = pages[0]!
  const destination = { url: `${FAKE_SITE_ORIGIN}/` }
  const go = vi.spyOn(page, 'go').mockResolvedValueOnce('unknown')
  expect(await instance.open('a', { tab, destination })).toEqual({ kind: 'unknown' })
  go.mockRestore()
  const document = vi.spyOn(page, 'document').mockRejectedValue(new Error('not read'))
  expect(await instance.open('a', { tab, destination })).toEqual({ kind: 'unknown' })
  document.mockRestore()
})

it('answers notFound for a tab of another scope, and touches nothing on it', async () => {
  const { fake, instance, open } = world()
  const page = await open('a')
  const name = page.outline.find(item => item.name === 'Name')?.ref ?? ''
  fake.performed()
  expect(await instance.find('b', { tab: page.tab, query: 'Save', role: null })).toMatchObject({
    kind: 'rejected',
    reason: 'notFound',
  })
  expect(
    await instance.act('b', {
      tab: page.tab,
      steps: [{ do: 'fill', on: { by: 'ref', ref: name }, value: { kind: 'text', text: 'x' } }],
    }),
  ).toMatchObject({ kind: 'rejected', reason: 'notFound' })
  expect(fake.performed()).toEqual([])
})

it('refuses a stale reference and does not find the element again by its name', async () => {
  const { fake, instance, open } = world()
  const page = await open('a')
  const name = page.outline.find(item => item.name === 'Name')?.ref ?? ''
  fake.replace()
  fake.performed()
  const answer = await instance.act('a', {
    tab: page.tab,
    steps: [{ do: 'fill', on: { by: 'ref', ref: name }, value: { kind: 'text', text: 'x' } }],
  })
  expect(answer).toMatchObject({
    kind: 'done',
    value: { outcomes: [{ kind: 'refused', reason: 'stale' }] },
  })
  expect(fake.performed()).toEqual([])
  await instance.open('a', { tab: page.tab, destination: { go: 'reload' } })
  const again = await instance.act('a', {
    tab: page.tab,
    steps: [{ do: 'fill', on: { by: 'ref', ref: name }, value: { kind: 'text', text: 'x' } }],
  })
  expect(again).toMatchObject({
    kind: 'done',
    value: { outcomes: [{ kind: 'refused', reason: 'stale' }] },
  })
})

it('runs one operation at a time on a tab and answers busy when its queue is full', async () => {
  const { instance, open } = world({ queuePerTab: 2 })
  const page = await open('a')
  const order: string[] = []
  const first = instance
    .act('a', {
      tab: page.tab,
      steps: [
        {
          do: 'fill',
          on: { by: 'name', role: 'textbox', name: 'Name' },
          value: { kind: 'text', text: 'one' },
        },
      ],
    })
    .then(answer => {
      order.push('first')
      return answer
    })
  const second = instance
    .read('a', { tab: page.tab, what: 'structure', scope: null, cursor: null })
    .then(answer => {
      order.push('second')
      return answer
    })
  const third = await instance.find('a', { tab: page.tab, query: 'Save', role: null })
  expect(third).toMatchObject({ kind: 'rejected', reason: 'busy' })
  const read = await second
  await first
  expect(order).toEqual(['first', 'second'])
  expect(read.kind === 'done' && read.value.content.includes('value="one"')).toBe(true)
})

it('answers capacity at the cap of tabs, counting the opens that were accepted', async () => {
  const { instance, open } = world({ tabsPerTenant: 2 })
  await open('a')
  const both = await Promise.all([
    instance.open('b', { tab: null, destination: { url: `${FAKE_SITE_ORIGIN}/help` } }),
    instance.open('a', { tab: null, destination: { url: `${FAKE_SITE_ORIGIN}/help` } }),
  ])
  expect(
    both.map(answer => (answer.kind === 'rejected' ? answer.reason : answer.kind)).sort(),
  ).toEqual(['capacity', 'done'])
})

it('answers closed for a tab of a browser process that is gone, and opens a new one after it', async () => {
  const { fake, instance, open } = world()
  const page = await open('a')
  fake.crash()
  await new Promise(resolve => setImmediate(resolve))
  expect(await instance.find('a', { tab: page.tab, query: 'Save', role: null })).toMatchObject({
    kind: 'rejected',
    reason: 'closed',
  })
  const fresh = await open('a')
  expect(fresh.tab).not.toEqual(page.tab)
})

it('answers closed for a tab an earlier instance of the tenant opened, and starts nothing for it', async () => {
  const earlier = world({}, 'first')
  const page = await earlier.open('a')
  const later = world({}, 'second')
  const name = page.outline.find(item => item.name === 'Name')?.ref ?? ''
  expect(
    await later.instance.find('a', { tab: page.tab, query: 'Save', role: null }),
  ).toMatchObject({
    kind: 'rejected',
    reason: 'closed',
  })
  expect(
    await later.instance.act('a', {
      tab: page.tab,
      steps: [{ do: 'fill', on: { by: 'ref', ref: name }, value: { kind: 'text', text: 'x' } }],
    }),
  ).toMatchObject({ kind: 'rejected', reason: 'closed' })
  expect(later.fake.observe()).toMatchObject({ live: 0, starting: 0, leaseHeld: 0 })
  expect(
    await later.instance.find('a', { tab: 'nonsense', query: 'Save', role: null }),
  ).toMatchObject({
    kind: 'rejected',
    reason: 'notFound',
  })
})

it('closes the tabs of a released scope and refuses that scope from then on', async () => {
  const { fake, instance, open } = world()
  const a = await open('a')
  const b = await open('b')
  await instance.release('a')
  expect(fake.observe().openPages).toEqual(['session:b'])
  expect(await instance.find('a', { tab: a.tab, query: 'Save', role: null })).toMatchObject({
    kind: 'rejected',
    reason: 'closed',
  })
  expect(await instance.find('b', { tab: b.tab, query: 'Save', role: null })).toMatchObject({
    kind: 'done',
  })
})

it('answers capacity when the machine has no seat left, and unavailable when its owner cannot be asked', async () => {
  const full = world()
  full.fake.nextLease('full')
  expect(
    await full.instance.open('a', { tab: null, destination: { url: `${FAKE_SITE_ORIGIN}/form` } }),
  ).toMatchObject({ kind: 'rejected', reason: 'capacity' })
  const unreachable = world()
  unreachable.fake.nextLease('unreachable')
  expect(
    await unreachable.instance.open('a', {
      tab: null,
      destination: { url: `${FAKE_SITE_ORIGIN}/form` },
    }),
  ).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
  expect(full.fake.observe()).toMatchObject({ live: 0, leaseHeld: 0 })
})

it('stops at the tripwire, says which one, and does not start again', async () => {
  const { fake, instance, open } = world()
  const page = await open('a')
  fake.trip('window-shown')
  await new Promise(resolve => setImmediate(resolve))
  expect(fake.observe().live).toBe(0)
  const answer = await instance.find('a', { tab: page.tab, query: 'Save', role: null })
  expect(answer).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
  expect(answer.kind === 'rejected' && answer.why?.includes('window-shown')).toBe(true)
  expect(
    await instance.open('a', { tab: null, destination: { url: `${FAKE_SITE_ORIGIN}/form` } }),
  ).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
})

it('learns of a tripwire touched elsewhere when it starts, and stays down', async () => {
  const { fake, instance } = world()
  fake.trip('became-active')
  const first = await instance.open('a', {
    tab: null,
    destination: { url: `${FAKE_SITE_ORIGIN}/form` },
  })
  expect(first).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
  expect(first.kind === 'rejected' && first.why?.includes('became-active')).toBe(true)
  const second = await instance.open('a', {
    tab: null,
    destination: { url: `${FAKE_SITE_ORIGIN}/form` },
  })
  expect(second.kind === 'rejected' && second.why?.includes('became-active')).toBe(true)
  expect(fake.observe()).toMatchObject({ live: 0, leaseHeld: 0 })
})

it('stops for good when the holder lets go of the tenant', async () => {
  const { fake, instance, open } = world()
  await open('a')
  await instance.stop()
  expect(fake.observe()).toMatchObject({ live: 0, leaseHeld: 0 })
  expect(
    await instance.open('a', { tab: null, destination: { url: `${FAKE_SITE_ORIGIN}/form` } }),
  ).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
})

it('refuses an address that is not on the web and an action with no steps', async () => {
  const { instance, open } = world()
  const page = await open('a')
  for (const url of ['javascript:alert(1)', 'file:///etc/hosts', 'chrome://settings'])
    expect(await instance.open('a', { tab: null, destination: { url } })).toMatchObject({
      kind: 'rejected',
      reason: 'invalidInput',
    })
  expect(await instance.act('a', { tab: page.tab, steps: [] })).toMatchObject({
    kind: 'rejected',
    reason: 'invalidInput',
  })
})

it('tells where a tab is now, and nothing for a tab it does not have', async () => {
  const { instance, open } = world()
  const page = await open('a')
  expect(await instance.where(page.tab, [])).toEqual({ site: FAKE_SITE_ORIGIN, elements: [] })
  expect(await instance.where('9.9', [])).toBeUndefined()
})

it('names what each reference is on the page now, and nothing for one the page no longer has', async () => {
  const { fake, instance, open } = world()
  const page = await open('a')
  const ref = (name: string) => page.outline.find(item => item.name === name)?.ref ?? ''
  const asked = [ref('Name'), ref('Save'), `${page.tab}~9~1`]
  expect(await instance.where(page.tab, asked)).toEqual({
    site: FAKE_SITE_ORIGIN,
    elements: [{ role: 'textbox', name: 'Name' }, { role: 'button', name: 'Save' }, null],
  })
  fake.replace()
  fake.performed()
  expect(await instance.where(page.tab, asked)).toEqual({
    site: FAKE_SITE_ORIGIN,
    elements: [null, null, null],
  })
  expect(fake.performed()).toEqual([])
  const again = await instance.act('a', {
    tab: page.tab,
    steps: [
      { do: 'fill', on: { by: 'ref', ref: ref('Name') }, value: { kind: 'text', text: 'x' } },
    ],
  })
  expect(again).toMatchObject({ value: { outcomes: [{ kind: 'refused', reason: 'stale' }] } })
  expect(await instance.where(page.tab, asked)).toEqual({
    site: FAKE_SITE_ORIGIN,
    elements: [null, null, null],
  })
})

it('names nothing by a reference of the document before, when the new one numbers its nodes the same', async () => {
  const { fake, instance, open } = world()
  const page = await open('a')
  const name = page.outline.find(item => item.name === 'Name')?.ref ?? ''
  const none = { site: FAKE_SITE_ORIGIN, elements: [null] }
  fake.renew()
  expect(await instance.where(page.tab, [name])).toEqual(none)
  fake.performed()
  const refused = await instance.act('a', {
    tab: page.tab,
    steps: [{ do: 'fill', on: { by: 'ref', ref: name }, value: { kind: 'text', text: 'x' } }],
  })
  expect(refused).toMatchObject({ value: { outcomes: [{ kind: 'refused', reason: 'stale' }] } })
  expect(fake.performed()).toEqual([])
  expect(await instance.where(page.tab, [name])).toEqual(none)
})

it('does not name an element of the page now by a reference read in the page before it', async () => {
  const { instance, open } = world()
  const page = await open('a')
  const heading = page.outline.find(item => item.role === 'heading')?.ref ?? ''
  const saved = await instance.act('a', {
    tab: page.tab,
    steps: [{ do: 'click', on: { by: 'name', role: 'button', name: 'Save' } }],
  })
  expect(saved).toMatchObject({ value: { title: 'Saved' } })
  expect(await instance.where(page.tab, [heading])).toEqual({
    site: FAKE_SITE_ORIGIN,
    elements: [null],
  })
  await instance.find('a', { tab: page.tab, query: 'Saved', role: null })
  expect(await instance.where(page.tab, [heading])).toEqual({
    site: FAKE_SITE_ORIGIN,
    elements: [null],
  })
})

function fakeTimers(): Timers & { fire(): void } {
  const due = new Set<() => void>()
  return {
    after(_ms, run) {
      due.add(run)
      return () => due.delete(run)
    },
    fire() {
      const now = [...due]
      due.clear()
      for (const run of now) run()
    },
  }
}
const settle = async () => {
  for (let turn = 0; turn < 8; turn += 1) await new Promise(resolve => setImmediate(resolve))
}
/** The fake's seat, whose giving back waits until the test lets it go. */
function heldBack(lease: ProcessLease): ProcessLease & { letGo(): void } {
  let go: () => void = () => undefined
  const gate = new Promise<void>(resolve => {
    go = resolve
  })
  return {
    acquire: () => lease.acquire(),
    release: () => gate.then(() => lease.release()),
    letGo: () => go(),
  }
}
const FORM = { tab: null, destination: { url: `${FAKE_SITE_ORIGIN}/form` } } as const

it('answers notFound for a tab name it never gave out, whatever its shape', async () => {
  const { fake, instance, open } = world()
  const page = await open('a')
  expect(page.tab).toBe('first.1.1')
  for (const tab of [
    '',
    'Xfirst.1.1',
    'firstX.1.1',
    'FIRST.1.1',
    'first.x.1',
    'first.00.1',
    'first.9.1',
  ])
    expect(await instance.find('a', { tab, query: 'Save', role: null })).toMatchObject({
      kind: 'rejected',
      reason: 'notFound',
    })
  expect(fake.observe().live).toBe(1)
})

it('refuses as stale a reference it did not give out, and touches nothing', async () => {
  const { fake, instance, open } = world()
  const page = await open('a')
  const ref = page.outline.find(item => item.name === 'Name')?.ref ?? ''
  const [tab, document, node] = ref.split('~')
  fake.performed()
  for (const each of [`${ref}~1`, `${tab}~0${document}~${node}`, `${tab}~${document}~0${node}`])
    expect(
      await instance.act('a', {
        tab: page.tab,
        steps: [{ do: 'fill', on: { by: 'ref', ref: each }, value: { kind: 'text', text: 'x' } }],
      }),
    ).toMatchObject({ kind: 'done', value: { outcomes: [{ kind: 'refused', reason: 'stale' }] } })
  expect(fake.performed()).toEqual([])
})

describe('the browser process', () => {
  it('stops after it stayed quiet for the idle time, gives its seat back, and starts anew', async () => {
    const timers = fakeTimers()
    const { fake, instance, open } = world({}, 'first', { timers })
    await open('a')
    await instance.release('a')
    expect(fake.observe().live).toBe(1)
    timers.fire()
    await settle()
    expect(fake.observe()).toMatchObject({ live: 0, leaseHeld: 0 })
    expect((await open('b')).tab).toBe('first.2.2')
  })

  it('stays while a tab is open, however long it waits', async () => {
    const timers = fakeTimers()
    const { fake, instance, open } = world({}, 'first', { timers })
    const page = await open('a')
    timers.fire()
    await settle()
    expect(fake.observe().live).toBe(1)
    expect(await instance.find('a', { tab: page.tab, query: 'Save', role: null })).toMatchObject({
      kind: 'done',
    })
  })

  it('stops after the idle time when it came up for a scope released while it started', async () => {
    const timers = fakeTimers()
    const { fake, instance } = world({}, 'first', { timers })
    const resume = fake.holdStarts()
    const pending = instance.open('a', FORM)
    await settle()
    await instance.release('a')
    resume()
    expect(await pending).toMatchObject({ kind: 'rejected', reason: 'closed' })
    expect(fake.observe().live).toBe(1)
    timers.fire()
    await settle()
    expect(fake.observe()).toMatchObject({ live: 0, leaseHeld: 0 })
  })

  it('answers unavailable when the backend cannot start it, and gives the seat back', async () => {
    const fake = createFakeBrowserBackend()
    for (const backend of [
      { start: async () => ({ unavailable: 'no browser on this machine' }) },
      { start: () => Promise.reject(new Error('the launcher crashed')) },
    ] satisfies BrowserBackend[]) {
      const { instance } = world({}, 'first', { backend, lease: fake.lease })
      expect(await instance.open('a', FORM)).toMatchObject({
        kind: 'rejected',
        reason: 'unavailable',
      })
      expect(fake.observe().leaseHeld).toBe(0)
    }
  })

  it.each(['heeds', 'ignores'])(
    'leaves nothing behind when stopped while starting, with a backend that %s the abort',
    async heed => {
      const fake = createFakeBrowserBackend()
      const backend: BrowserBackend =
        heed === 'heeds'
          ? fake.backend
          : {
              start: ({ tripped }) =>
                fake.backend.start({ tripped, signal: new AbortController().signal }),
            }
      const { instance } = world({}, 'first', { backend, lease: fake.lease })
      const resume = fake.holdStarts()
      const pending = instance.open('a', FORM)
      await settle()
      const stopping = instance.stop()
      resume()
      await stopping
      expect(await pending).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
      await settle()
      expect(fake.observe()).toMatchObject({ live: 0, starting: 0, leaseHeld: 0 })
    },
  )

  it('leaves nothing behind when the tripwire is touched while a backend that ignores the abort starts', async () => {
    const fake = createFakeBrowserBackend()
    const backend: BrowserBackend = {
      start: ({ tripped }) => fake.backend.start({ tripped, signal: new AbortController().signal }),
    }
    const { instance } = world({}, 'first', { backend, lease: fake.lease })
    const resume = fake.holdStarts()
    const pending = instance.open('a', FORM)
    await settle()
    fake.trip('window-shown')
    resume()
    expect(await pending).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
    await settle()
    expect(fake.observe()).toMatchObject({ live: 0, starting: 0, leaseHeld: 0 })
  })

  it('answers a stop while starting without waiting for a start that ends only when told to', async () => {
    const fake = createFakeBrowserBackend()
    const backend: BrowserBackend = {
      start: ({ signal }) =>
        new Promise(resolve =>
          signal.addEventListener('abort', () =>
            resolve({ unavailable: 'stopped while starting' }),
          ),
        ),
    }
    const { instance } = world({}, 'first', { backend, lease: fake.lease })
    const pending = instance.open('a', FORM)
    await settle()
    await instance.stop()
    expect(await pending).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
    expect(fake.observe().leaseHeld).toBe(0)
  })

  it('stops after the idle time a process that came up quiet after the one before it went down', async () => {
    const timers = fakeTimers()
    const { fake, instance, open } = world({}, 'first', { timers })
    await open('a')
    await instance.release('a')
    fake.crash()
    await settle()
    const resume = fake.holdStarts()
    const pending = instance.open('b', FORM)
    await settle()
    await instance.release('b')
    resume()
    expect(await pending).toMatchObject({ kind: 'rejected', reason: 'closed' })
    timers.fire()
    await settle()
    expect(fake.observe()).toMatchObject({ live: 0, leaseHeld: 0 })
  })

  it('opens a tab for an open that came while the gone process gave its seat back', async () => {
    const fake = createFakeBrowserBackend()
    const lease = heldBack(fake.lease)
    const { instance, open } = world({ tabsPerTenant: 1 }, 'first', {
      backend: fake.backend,
      lease,
    })
    await open('a')
    fake.crash()
    await settle()
    const pending = instance.open('a', FORM)
    await settle()
    expect(fake.observe().live).toBe(0)
    lease.letGo()
    expect(await pending).toMatchObject({ kind: 'done', value: { tab: 'first.2.2' } })
  })

  it('answers a stop only after the seat is given back', async () => {
    const fake = createFakeBrowserBackend()
    const lease = heldBack(fake.lease)
    const { instance, open } = world({}, 'first', { backend: fake.backend, lease })
    await open('a')
    let answered = false
    const stopping = instance.stop().then(() => {
      answered = true
    })
    await settle()
    expect(answered).toBe(false)
    lease.letGo()
    await stopping
    expect(fake.observe()).toMatchObject({ live: 0, leaseHeld: 0 })
  })

  it('starts nothing for an open that waited for the gone process when the holder let go meanwhile', async () => {
    const fake = createFakeBrowserBackend()
    const lease = heldBack(fake.lease)
    const { instance, open } = world({}, 'first', { backend: fake.backend, lease })
    await open('a')
    fake.crash()
    await settle()
    const pending = instance.open('a', FORM)
    await settle()
    const stopping = instance.stop()
    lease.letGo()
    await stopping
    expect(await pending).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
    await settle()
    expect(fake.observe()).toMatchObject({ live: 0, starting: 0, leaseHeld: 0 })
  })
})

describe('an action lands only on the site it was released for (table three)', () => {
  const OTHER = 'http://other.test'
  const presses = (count: number) =>
    Array.from({ length: count }, () => ({ do: 'press', key: 'Tab' }) as const)

  // Seeded, so a red run repeats.
  function draws(seed: number) {
    let state = seed >>> 0
    return (below: number) => {
      state = (state + 0x6d2b79f5) >>> 0
      let t = state
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below)
    }
  }

  it('performs no step once the page is on another site, wherever the move comes', async () => {
    const next = draws(1216)
    for (let round = 0; round < 60; round += 1) {
      const { fake, instance, open } = world()
      const page = await open('a')
      const count = 1 + next(4)
      const moveAfter = next(count + 1)
      fake.performed()
      if (moveAfter > 0 && moveAfter < count) fake.moveAfter(moveAfter, OTHER)
      const answer = await instance.act('a', {
        tab: page.tab,
        steps: presses(count),
        expect: FAKE_SITE_ORIGIN,
      })
      if (answer.kind !== 'done') throw new Error(JSON.stringify(answer))
      const moved = moveAfter > 0 && moveAfter < count
      const performed = fake.performed().length
      expect(performed, `round ${round}`).toBe(moved ? moveAfter : count)
      const last = answer.value.outcomes.at(-1)
      if (moved) {
        expect(answer.value.outcomes).toHaveLength(moveAfter + 1)
        expect(last).toEqual({ kind: 'refused', reason: 'moved', candidates: [] })
        expect(new URL(answer.value.url).origin).toBe(OTHER)
      } else expect(answer.value.outcomes.every(outcome => outcome.kind === 'done')).toBe(true)
    }
  })

  it('refuses the first step when the page is already on another site', async () => {
    const { fake, instance, open } = world()
    const page = await open('a')
    fake.performed()
    const answer = await instance.act('a', { tab: page.tab, steps: presses(2), expect: OTHER })
    expect(answer).toMatchObject({
      kind: 'done',
      value: { outcomes: [{ kind: 'refused', reason: 'moved', candidates: [] }] },
    })
    expect(fake.performed()).toEqual([])
  })

  it('holds the site of the first step when the release named none', async () => {
    const { fake, instance, open } = world()
    const page = await open('a')
    fake.performed()
    fake.moveAfter(1, OTHER)
    const answer = await instance.act('a', { tab: page.tab, steps: presses(3) })
    expect(answer).toMatchObject({
      kind: 'done',
      value: { outcomes: [{ kind: 'done' }, { kind: 'refused', reason: 'moved' }] },
    })
    expect(fake.performed()).toHaveLength(1)
  })
})

/** The backend with each page's opening held until resumed, failing it when asked. */
function heldOpens(backend: BrowserBackend) {
  const held: { resume: () => void }[] = []
  let failing = false
  const wrapped: BrowserBackend = {
    async start(input) {
      const driver = await backend.start(input)
      if (!('open' in driver)) return driver
      return new Proxy(driver, {
        get(of, key) {
          if (key !== 'open') {
            const value = Reflect.get(of, key) as unknown
            return typeof value === 'function' ? value.bind(of) : value
          }
          return async (...[identity, gate]: Parameters<typeof driver.open>) => {
            await new Promise<void>(resume => held.push({ resume }))
            if (failing) throw new Error('the process is gone')
            return of.open(identity, gate)
          }
        },
      })
    },
  }
  return {
    backend: wrapped,
    resume: () => held.shift()?.resume(),
    fail: () => {
      failing = true
    },
    succeed: () => {
      failing = false
    },
  }
}

describe('a page that could not be kept once it opened', () => {
  it('answers closed when the browser process ends while a page opens, and keeps no room for it', async () => {
    const fake = createFakeBrowserBackend()
    const opens = heldOpens(fake.backend)
    const { instance } = world({ tabsPerTenant: 1 }, 'first', {
      backend: opens.backend,
      lease: fake.lease,
    })
    opens.fail()
    const pending = instance.open('a', FORM)
    await settle()
    opens.resume()
    expect(await pending).toMatchObject({ kind: 'rejected', reason: 'closed' })
    expect(fake.observe().openPages).toEqual([])
    opens.succeed()
    const next = instance.open('a', FORM)
    await settle()
    opens.resume()
    expect(await next).toMatchObject({ kind: 'done' })
  })

  it('closes the page it opened for a scope released while it opened', async () => {
    const fake = createFakeBrowserBackend()
    const opens = heldOpens(fake.backend)
    const { instance } = world({}, 'first', { backend: opens.backend, lease: fake.lease })
    const pending = instance.open('a', FORM)
    await settle()
    await instance.release('a')
    opens.resume()
    expect(await pending).toMatchObject({ kind: 'rejected', reason: 'closed' })
    expect(fake.observe().openPages).toEqual([])
  })
})

describe('reading with a limit and as nodes', () => {
  const pageText = (length: number) =>
    Array.from({ length: length }, (_, i) => String.fromCharCode(97 + (i % 26))).join('')

  function wrapped(
    backend: BrowserBackend,
    overrides: { text?: string; tree?: readonly TreeNode[] },
  ) {
    const wrapPage = (page: DriverPage): DriverPage =>
      new Proxy(page, {
        get(target, prop) {
          if (prop === 'text' && overrides.text !== undefined) return async () => overrides.text
          if (prop === 'tree' && overrides.tree !== undefined) return async () => overrides.tree
          const value = Reflect.get(target, prop, target)
          return typeof value === 'function'
            ? (value as (...args: unknown[]) => unknown).bind(target)
            : value
        },
      })
    return new Proxy(backend, {
      get(target, prop) {
        if (prop === 'start') {
          return async (input: Parameters<BrowserBackend['start']>[0]) => {
            const driver = await target.start(input)
            if (!('open' in driver)) return driver
            return new Proxy(driver, {
              get(driverTarget, driverProp) {
                if (driverProp === 'open')
                  return async (identity: ScopeKey, gate: () => boolean) =>
                    wrapPage(await driverTarget.open(identity, gate))
                const value = Reflect.get(driverTarget, driverProp, driverTarget)
                return typeof value === 'function'
                  ? (value as (...args: unknown[]) => unknown).bind(driverTarget)
                  : value
              },
            })
          }
        }
        const value = Reflect.get(target, prop, target)
        return typeof value === 'function'
          ? (value as (...args: unknown[]) => unknown).bind(target)
          : value
      },
    })
  }

  function longWorld(
    policy: Partial<BrowserPolicy>,
    overrides: { text?: string; tree?: readonly TreeNode[] },
  ) {
    const fake = createFakeBrowserBackend()
    return world(policy, 'first', {
      backend: wrapped(fake.backend, overrides),
      lease: fake.lease,
    })
  }

  it('keeps the default read at readChars, byte for byte, and gives no nodes for text', async () => {
    const text = pageText(30_000)
    const { instance, open } = longWorld({}, { text })
    const page = await open('a')
    const answer = await instance.read('a', {
      tab: page.tab,
      what: 'text',
      scope: null,
      cursor: null,
    })
    expect(answer).toMatchObject({
      kind: 'done',
      value: { tab: page.tab, what: 'text', content: text.slice(0, 12_000), cursor: '12000' },
    })
    expect(answer.kind === 'done' && 'nodes' in answer.value).toBe(false)
    expect(DEFAULT_BROWSER_POLICY.readChars).toBe(12_000)
    expect(DEFAULT_BROWSER_POLICY.readCharsMax).toBe(64_000)
  })

  it.each([
    ['the default', undefined, 12_000, '12000'],
    ['below the default', 100, 100, '100'],
    ['between the default and the maximum', 20_000, 20_000, '20000'],
    ['above the maximum', 100_000, 64_000, '64000'],
  ])('reads %s: limit %s gives %i characters', async (_name, limit, size, cursor) => {
    const text = pageText(100_000)
    const { instance, open } = longWorld({}, { text })
    const page = await open('a')
    const answer = await instance.read('a', {
      tab: page.tab,
      what: 'text',
      scope: null,
      cursor: null,
      ...(limit === undefined ? {} : { limit }),
    })
    expect(answer).toMatchObject({
      kind: 'done',
      value: { content: text.slice(0, size), cursor },
    })
    expect(answer.kind === 'done' && answer.value.content.length).toBe(size)
  })

  it('starts a limited read at its cursor and continues from where the limit ended', async () => {
    const text = pageText(1_000)
    const { instance, open } = longWorld({}, { text })
    const page = await open('a')
    const second = await instance.read('a', {
      tab: page.tab,
      what: 'text',
      scope: null,
      cursor: '100',
      limit: 150,
    })
    expect(second).toMatchObject({
      kind: 'done',
      value: { content: text.slice(100, 250), cursor: '250' },
    })
    const last = await instance.read('a', {
      tab: page.tab,
      what: 'text',
      scope: null,
      cursor: '900',
      limit: 150,
    })
    expect(last).toMatchObject({
      kind: 'done',
      value: { content: text.slice(900), cursor: null },
    })
  })

  it.each([0, -1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
    'refuses a limit that is not a positive safe integer: %s',
    async limit => {
      const { instance, open } = longWorld({}, { text: pageText(100) })
      const page = await open('a')
      expect(
        await instance.read('a', {
          tab: page.tab,
          what: 'text',
          scope: null,
          cursor: null,
          limit,
        }),
      ).toMatchObject({ kind: 'rejected', reason: 'invalidInput' })
    },
  )

  it('reads one character when the limit is one', async () => {
    const text = pageText(100)
    const { instance, open } = longWorld({}, { text })
    const page = await open('a')
    const answer = await instance.read('a', {
      tab: page.tab,
      what: 'text',
      scope: null,
      cursor: null,
      limit: 1,
    })
    expect(answer).toMatchObject({
      kind: 'done',
      value: { content: text.slice(0, 1), cursor: '1' },
    })
  })

  it('clips to a policy maximum smaller than the default and larger than the requested limit', async () => {
    const text = pageText(5_000)
    const { instance, open } = longWorld({ readCharsMax: 500 }, { text })
    const page = await open('a')
    const capped = await instance.read('a', {
      tab: page.tab,
      what: 'text',
      scope: null,
      cursor: null,
      limit: 2_000,
    })
    expect(capped).toMatchObject({
      kind: 'done',
      value: { content: text.slice(0, 500), cursor: '500' },
    })
    const small = await instance.read('a', {
      tab: page.tab,
      what: 'text',
      scope: null,
      cursor: null,
      limit: 100,
    })
    expect(small).toMatchObject({
      kind: 'done',
      value: { content: text.slice(0, 100), cursor: '100' },
    })
  })

  it('reads a long page in fewer calls when the limit is larger', async () => {
    const text = pageText(30_000)
    const { instance, open } = longWorld({}, { text })
    const page = await open('a')
    const count = async (limit: number | undefined) => {
      let cursor: string | null = null
      let calls = 0
      for (;;) {
        const answer = await instance.read('a', {
          tab: page.tab,
          what: 'text',
          scope: null,
          cursor,
          ...(limit === undefined ? {} : { limit }),
        })
        if (answer.kind !== 'done') throw new Error('read failed')
        calls += 1
        cursor = answer.value.cursor
        if (cursor === null) return calls
      }
    }
    expect(await count(undefined)).toBe(3)
    expect(await count(20_000)).toBe(2)
  })

  it('gives nodes for a structure read that match its text lines and mask passwords', async () => {
    const { instance, open } = world()
    const page = await open('a')
    const secretRef = page.outline.find(item => item.name === 'Secret')?.ref ?? ''
    await instance.act('a', {
      tab: page.tab,
      steps: [
        {
          do: 'fill',
          on: { by: 'ref', ref: secretRef },
          value: { kind: 'text', text: 'hunter2-node' },
        },
      ],
    })
    const answer = await instance.read('a', {
      tab: page.tab,
      what: 'structure',
      scope: null,
      cursor: null,
    })
    if (answer.kind !== 'done') throw new Error('read failed')
    const lines = answer.value.content.split('\n')
    const nodes = answer.value.nodes ?? []
    expect(nodes).toHaveLength(lines.length)
    expect(answer.value.content).not.toContain('hunter2-node')
    const secret = nodes.find(each => each.name === 'Secret')
    expect(secret).toMatchObject({ role: 'textbox', value: PASSWORD_MASK })
    expect(secret?.ref).not.toBeNull()
    nodes.forEach((each, index) => {
      const line = lines[index] ?? ''
      expect(line.startsWith(`${'  '.repeat(each.depth)}${each.role} `)).toBe(true)
      expect(line.includes(' ref=')).toBe(each.ref !== null)
      expect(line.includes(' value="')).toBe(each.value !== null)
    })
  })

  it('gives the nodes of the lines each structure page returns, losing none and repeating only a line cut across pages', async () => {
    const tree: TreeNode[] = Array.from({ length: 400 }, (_, i) => ({
      node: i + 1,
      role: 'textbox',
      name: `Field ${String(i)} with a long enough label to pass the limit`,
      states: [],
      value: `value-${String(i)}`,
      secret: false,
      parent: null,
    }))
    const { instance, open } = longWorld({}, { tree })
    const page = await open('a')
    const seen: string[] = []
    const refs: string[] = []
    const ordered: string[] = []
    let cursor: string | null = null
    let calls = 0
    let whole = ''
    for (;;) {
      const answer = await instance.read('a', {
        tab: page.tab,
        what: 'structure',
        scope: null,
        cursor,
        limit: 500,
      })
      if (answer.kind !== 'done') throw new Error('read failed')
      calls += 1
      const { content, nodes = [] } = answer.value
      const lines = content.split('\n').filter(line => line !== '')
      whole += content
      expect(lines).toHaveLength(nodes.length)
      lines.forEach((line, index) => {
        const node = nodes[index]
        expect(node).toBeDefined()
        if (node === undefined) return
        const full = `${'  '.repeat(node.depth)}${node.role} "${node.name}" value="${node.value}" ref=${node.ref}`
        expect(full.includes(line)).toBe(true)
      })
      seen.push(...nodes.map(each => `${each.role}:${each.name}`))
      refs.push(...nodes.flatMap(each => (each.ref === null ? [] : [each.ref])))
      for (const each of nodes) if (ordered.at(-1) !== each.name) ordered.push(each.name)
      cursor = answer.value.cursor
      if (cursor === null) break
    }
    expect(calls).toBeGreaterThan(1)
    expect(ordered).toHaveLength(400)
    expect(new Set(seen).size).toBe(400)
    expect(new Set(refs).size).toBe(400)
    expect(ordered[0]).toBe('Field 0 with a long enough label to pass the limit')
    expect(ordered[399]).toBe('Field 399 with a long enough label to pass the limit')
    expect(whole).toContain('Field 0 with a long enough label')
    expect(whole).toContain('Field 399 with a long enough label')
  })

  it('gives no node for an empty structure page, and the next line when a cursor starts right after a newline', async () => {
    const tree: TreeNode[] = Array.from({ length: 3 }, (_, i) => ({
      node: i + 1,
      role: 'button',
      name: `Button ${String(i)}`,
      states: [],
      value: null,
      secret: false,
      parent: null,
    }))
    const { instance, open } = longWorld({}, { tree })
    const page = await open('a')
    const full = await instance.read('a', {
      tab: page.tab,
      what: 'structure',
      scope: null,
      cursor: null,
    })
    if (full.kind !== 'done') throw new Error('read failed')
    const firstLine = 'button "Button 0" ref=' + (full.value.nodes?.[0]?.ref ?? '')
    const afterNewline = String(firstLine.length + 1)
    const rest = await instance.read('a', {
      tab: page.tab,
      what: 'structure',
      scope: null,
      cursor: afterNewline,
    })
    if (rest.kind !== 'done') throw new Error('read failed')
    expect(rest.value.nodes?.map(node => node.name)).toEqual(['Button 1', 'Button 2'])
    expect(rest.value.content.startsWith('button "Button 1"')).toBe(true)
    const end = String(full.value.content.length)
    const empty = await instance.read('a', {
      tab: page.tab,
      what: 'structure',
      scope: null,
      cursor: end,
    })
    expect(empty).toMatchObject({ kind: 'done', value: { content: '', cursor: null } })
    expect(empty.kind === 'done' && empty.value.nodes).toEqual([])
  })
})

describe('capacity across sessions', () => {
  it('frees a released session’s tabs for another session and refuses a foreign close', async () => {
    const { instance, open } = world({ tabsPerTenant: 1 })
    const first = await open('a')
    expect(await instance.tabs('b', { close: first.tab })).toMatchObject({
      kind: 'rejected',
      reason: 'notFound',
    })
    expect(
      await instance.open('b', { tab: null, destination: { url: `${FAKE_SITE_ORIGIN}/help` } }),
    ).toMatchObject({ kind: 'rejected', reason: 'capacity' })
    await instance.release('a')
    expect(
      await instance.open('b', { tab: null, destination: { url: `${FAKE_SITE_ORIGIN}/help` } }),
    ).toMatchObject({ kind: 'done' })
  })
})

describe('reclaiming idle tabs', () => {
  it('closes the least recently used idle tab before answering capacity, and keeps fresh and person-held tabs', async () => {
    let now = 1_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    try {
      const { instance, open } = world({ tabsPerTenant: 2, tabIdleMs: 1_000 })
      const first = await open('a')
      now += 400
      const second = await open('b')
      now += 700
      const third = await open('c')
      expect(third.tab).not.toBe(first.tab)
      expect(third.tab).not.toBe(second.tab)
      const a = await instance.tabs('a', { close: null })
      const b = await instance.tabs('b', { close: null })
      expect(a).toMatchObject({ kind: 'done', value: [] })
      expect(b).toMatchObject({ kind: 'done', value: [{ tab: second.tab }] })

      await instance.give('b', { tab: second.tab, token: 'person-token', returnAfterMs: null })
      now += 1_500
      await instance.read('c', { tab: third.tab, what: 'text', scope: null, cursor: null })
      expect(
        await instance.open('d', {
          tab: null,
          destination: { url: `${FAKE_SITE_ORIGIN}/help` },
        }),
      ).toMatchObject({ kind: 'rejected', reason: 'capacity' })
      expect(await instance.tabs('b', { close: null })).toMatchObject({
        kind: 'done',
        value: [{ tab: second.tab, hold: { holder: 'person' } }],
      })
    } finally {
      spy.mockRestore()
    }
  })

  it('sweeps again for the next tab due after closing the first, at its own deadline', async () => {
    let now = 3_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    const scheduled: { ms: number; run: () => void; cancelled: boolean }[] = []
    const timers: Timers = {
      after(ms, run) {
        const item = { ms, run, cancelled: false }
        scheduled.push(item)
        return () => {
          item.cancelled = true
        }
      },
    }
    try {
      const { instance, open } = world({ tabIdleMs: 1_000 }, 'first', { timers })
      const first = await open('a')
      now += 400
      const second = await open('b')
      now += 600
      for (const item of scheduled.filter(each => !each.cancelled)) {
        item.cancelled = true
        item.run()
      }
      await settle()
      expect(
        await instance.read('a', { tab: first.tab, what: 'text', scope: null, cursor: null }),
      ).toMatchObject({ kind: 'rejected', reason: 'notFound' })
      const next = scheduled.filter(item => !item.cancelled)
      expect(next).toHaveLength(1)
      expect(next[0]?.ms).toBe(400)
      now += 400
      if (next[0] !== undefined) {
        next[0].cancelled = true
        next[0].run()
      }
      await settle()
      expect(
        await instance.read('b', { tab: second.tab, what: 'text', scope: null, cursor: null }),
      ).toMatchObject({ kind: 'rejected', reason: 'notFound' })
    } finally {
      spy.mockRestore()
    }
  })

  it('keeps a tab that still has an operation waiting when the sweep fires', async () => {
    let now = 4_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    const timers = fakeTimers()
    let release: () => void = () => undefined
    const gate = new Promise<void>(resolve => {
      release = resolve
    })
    const inner = createFakeBrowserBackend()
    const wrappedPage = (page: DriverPage): DriverPage =>
      new Proxy(page, {
        get(target, prop) {
          if (prop === 'text')
            return async (scope: Parameters<DriverPage['text']>[0]) => {
              await gate
              return target.text(scope)
            }
          const value = Reflect.get(target, prop, target)
          return typeof value === 'function' ? value.bind(target) : value
        },
      })
    const backend: BrowserBackend = {
      start: async input => {
        const driver = await inner.backend.start(input)
        if ('unavailable' in driver) return driver
        return new Proxy(driver, {
          get(target, prop) {
            if (prop === 'open')
              return async (...[identity, gate]: Parameters<typeof driver.open>) =>
                wrappedPage(await target.open(identity, gate))
            const value = Reflect.get(target, prop, target)
            return typeof value === 'function' ? value.bind(target) : value
          },
        })
      },
    }
    try {
      const { instance, open } = world({ tabIdleMs: 1_000 }, 'first', { timers, backend })
      const page = await open('a')
      const reading = instance.read('a', {
        tab: page.tab,
        what: 'text',
        scope: null,
        cursor: null,
      })
      await settle()
      now += 2_000
      timers.fire()
      await settle()
      release()
      expect(await reading).toMatchObject({ kind: 'done' })
      expect(await instance.tabs('a', { close: null })).toMatchObject({
        kind: 'done',
        value: [{ tab: page.tab }],
      })
    } finally {
      spy.mockRestore()
    }
  })

  it('closes an idle tab when its idle time passes, and leaves a fresh one open', async () => {
    let now = 2_000_000
    const spy = vi.spyOn(Date, 'now').mockImplementation(() => now)
    const timers = fakeTimers()
    try {
      const { instance, open } = world({ tabIdleMs: 1_000 }, 'first', { timers })
      const page = await open('a')
      now += 1_500
      timers.fire()
      expect(
        await instance.read('a', { tab: page.tab, what: 'text', scope: null, cursor: null }),
      ).toMatchObject({ kind: 'rejected', reason: 'notFound' })
      const fresh = await open('a')
      timers.fire()
      expect(
        await instance.read('a', { tab: fresh.tab, what: 'text', scope: null, cursor: null }),
      ).toMatchObject({ kind: 'done' })
    } finally {
      spy.mockRestore()
    }
  })
})
