import { expect, it } from 'vitest'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type BrowserPolicy,
} from '@omne-harness/browser'
import { createFakeBrowserBackend, FAKE_SITE_ORIGIN } from '@omne-harness/browser/testing'

function world(policy: Partial<BrowserPolicy> = {}, incarnation = 'first') {
  const fake = createFakeBrowserBackend()
  const instance = createBrowserInstance({
    backend: fake.backend,
    lease: fake.lease,
    policy: { ...DEFAULT_BROWSER_POLICY, ...policy },
    clock: () => '2026-12-15T00:00:00.000Z',
    incarnation,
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
      steps: [{ do: 'fill', on: { by: 'ref', ref: name }, text: 'x' }],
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
    steps: [{ do: 'fill', on: { by: 'ref', ref: name }, text: 'x' }],
  })
  expect(answer).toMatchObject({
    kind: 'done',
    value: { outcomes: [{ kind: 'refused', reason: 'stale' }] },
  })
  expect(fake.performed()).toEqual([])
  await instance.open('a', { tab: page.tab, destination: { go: 'reload' } })
  const again = await instance.act('a', {
    tab: page.tab,
    steps: [{ do: 'fill', on: { by: 'ref', ref: name }, text: 'x' }],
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
      steps: [{ do: 'fill', on: { by: 'name', role: 'textbox', name: 'Name' }, text: 'one' }],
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
      steps: [{ do: 'fill', on: { by: 'ref', ref: name }, text: 'x' }],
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
  expect(fake.observe().openPages).toEqual(['b'])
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
  fake.trip('pasteboard-changed')
  const first = await instance.open('a', {
    tab: null,
    destination: { url: `${FAKE_SITE_ORIGIN}/form` },
  })
  expect(first).toMatchObject({ kind: 'rejected', reason: 'unavailable' })
  expect(first.kind === 'rejected' && first.why?.includes('pasteboard-changed')).toBe(true)
  const second = await instance.open('a', {
    tab: null,
    destination: { url: `${FAKE_SITE_ORIGIN}/form` },
  })
  expect(second.kind === 'rejected' && second.why?.includes('pasteboard-changed')).toBe(true)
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
  expect(await instance.where(page.tab)).toBe(FAKE_SITE_ORIGIN)
  expect(await instance.where('9.9')).toBeUndefined()
})
