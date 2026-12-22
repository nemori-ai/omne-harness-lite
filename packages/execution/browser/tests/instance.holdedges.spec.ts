import { describe, expect, it } from 'vitest'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type BrowserBackend,
  type ScopeKey,
} from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  NO_SECRETS,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

function countingHides(fake: ReturnType<typeof createFakeBrowserBackend>) {
  let hides = 0
  const backend: BrowserBackend = {
    async start(input) {
      const driver = await fake.backend.start(input)
      if ('unavailable' in driver) return driver
      return new Proxy(driver, {
        get(target, prop) {
          if (prop === 'open') {
            return async (identity: ScopeKey) => {
              const page = await target.open(identity)
              return new Proxy(page, {
                get(pageTarget, pageProp) {
                  if (pageProp === 'hide') {
                    return async () => {
                      hides += 1
                      await pageTarget.hide()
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
  return { backend, hides: () => hides }
}

function world(backend?: BrowserBackend, fake = createFakeBrowserBackend()) {
  const instance = createBrowserInstance({
    tenantIdentity: NO_TENANT_IDENTITY,
    backend: backend ?? fake.backend,
    lease: fake.lease,
    policy: DEFAULT_BROWSER_POLICY,
    clock: () => '2026-12-22T00:00:00.000Z',
    incarnation: 'first',
    secrets: NO_SECRETS,
  })
  const open = async (scope: string, path = '/form') => {
    const answer = await instance.open(scope, {
      tab: null,
      destination: { url: `${FAKE_SITE_ORIGIN}${path}` },
    })
    if (answer.kind !== 'done') throw new Error(JSON.stringify(answer))
    return answer.value
  }
  return { fake, instance, open }
}

describe('the hold edges of a tab', () => {
  it('takes back an agent-held tab without marking it used or changing its hold', async () => {
    const { instance, open } = world()
    const page = await open('a')
    const back = await instance.takeBack('a', { tab: page.tab, token: 't1' })
    expect(back).toMatchObject({
      kind: 'done',
      value: { tab: page.tab, events: [] },
    })
    expect(await instance.tabs('a', { close: null })).toMatchObject({
      kind: 'done',
      value: [{ tab: page.tab, hold: { holder: 'agent' } }],
    })
  })

  it('does not hide the page when a hidden person-held tab is taken back', async () => {
    const fake = createFakeBrowserBackend()
    const counter = countingHides(fake)
    const { instance, open } = world(counter.backend, fake)
    const page = await open('a')
    await instance.give('a', { tab: page.tab, token: 't1' })
    const back = await instance.takeBack('a', { tab: page.tab, token: 't1' })
    expect(back).toMatchObject({ kind: 'done' })
    expect(counter.hides()).toBe(0)
  })

  it('does not hide the page when hiding an agent-held tab', async () => {
    const fake = createFakeBrowserBackend()
    const counter = countingHides(fake)
    const { instance, open } = world(counter.backend, fake)
    const page = await open('a')
    expect(await instance.hide(page.tab)).toBe('hidden')
    expect(counter.hides()).toBe(0)
  })

  it('does not hide the page when a tab held by the agent is given back', async () => {
    const fake = createFakeBrowserBackend()
    const counter = countingHides(fake)
    const { instance, open } = world(counter.backend, fake)
    const page = await open('a')
    expect(await instance.giveBack(page.tab, null)).toBe('returned')
    expect(counter.hides()).toBe(0)
  })

  it('tells the next receipt the person used a tab given back', async () => {
    const { instance, open } = world()
    const page = await open('a')
    await instance.give('a', { tab: page.tab, token: 't1' })
    expect(await instance.giveBack(page.tab, { token: 't1', waits: 'no' })).toBe('returned')
    const acted = await instance.act('a', {
      tab: page.tab,
      steps: [{ do: 'press', key: 'Tab' }],
    })
    expect(acted).toMatchObject({
      kind: 'done',
      value: { events: [{ kind: 'person-used' }] },
    })
  })

  it('does not let a step by position use a shot taken before the person used the tab', async () => {
    const { instance, open } = world()
    const page = await open('a', '/board')
    expect(await instance.shot('a', { tab: page.tab, scope: null, longSide: 800 })).toMatchObject({
      kind: 'done',
    })
    await instance.give('a', { tab: page.tab, token: 't1' })
    expect(await instance.giveBack(page.tab, { token: 't1', waits: 'no' })).toBe('returned')
    const acted = await instance.act('a', {
      tab: page.tab,
      steps: [{ do: 'click', on: { by: 'point', x: 16, y: 30 } }],
    })
    expect(acted).toMatchObject({
      kind: 'done',
      value: { outcomes: [{ kind: 'refused', reason: 'no-shot' }] },
    })
  })
})
