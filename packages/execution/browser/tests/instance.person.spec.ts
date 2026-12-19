import { describe, expect, it } from 'vitest'
import type { BrowserStep } from '@omne-harness/execution-environment-contract'
import { createBrowserInstance, DEFAULT_BROWSER_POLICY } from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  NO_SECRETS,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

async function world(path = '/form') {
  const fake = createFakeBrowserBackend()
  const instance = createBrowserInstance({
    tenantIdentity: NO_TENANT_IDENTITY,
    backend: fake.backend,
    lease: fake.lease,
    policy: DEFAULT_BROWSER_POLICY,
    clock: () => '2026-12-18T00:00:00.000Z',
    incarnation: 'person',
    secrets: NO_SECRETS,
  })
  const page = await instance.open('a', {
    tab: null,
    destination: { url: `${FAKE_SITE_ORIGIN}${path}` },
  })
  if (page.kind !== 'done') throw new Error(JSON.stringify(page))
  const hold = async () => {
    const listed = await instance.tabs('a', { close: null })
    return listed.kind === 'done' ? listed.value[0]?.hold : undefined
  }
  return { fake, instance, tab: page.value.tab, hold }
}

const at = (x: number, y: number): BrowserStep => ({ do: 'click', on: { by: 'point', x, y } })

describe('what the person does to a tab, named by its number alone', () => {
  it('takes a tab the agent holds by showing it, hides it, and gives it back', async () => {
    const { fake, instance, tab, hold } = await world()
    expect(await instance.show(tab, 'yes')).toBe('shown')
    expect(await hold()).toEqual({ holder: 'person', window: 'shown', why: 'person', token: null })
    expect(await instance.hide(tab)).toBe('hidden')
    expect(await hold()).toEqual({ holder: 'person', window: 'hidden', why: 'person', token: null })
    expect(await instance.show(tab, 'yes')).toBe('shown')
    expect(await instance.giveBack(tab, null)).toBe('returned')
    expect(await hold()).toEqual({ holder: 'agent' })
    expect(fake.windows()).toBe(0)
  })

  it('leaves a tab the agent holds as it is when the person hides it or gives it back', async () => {
    const { fake, instance, tab, hold } = await world('/board')
    await instance.shot('a', { tab, scope: null, longSide: 800 })
    expect(await instance.hide(tab)).toBe('hidden')
    expect(await instance.giveBack(tab, null)).toBe('returned')
    expect(await hold()).toEqual({ holder: 'agent' })
    const acted = await instance.act('a', { tab, steps: [at(16, 30)] })
    expect(acted).toMatchObject({ kind: 'done', value: { outcomes: [{ kind: 'done' }] } })
    expect(fake.points()).toHaveLength(1)
  })

  it('does nothing to a tab once the holder lets go of the tenant', async () => {
    const { instance, tab } = await world()
    const stopping = instance.stop()
    expect(await instance.show(tab, 'yes')).toBe('not-found')
    expect(await instance.hide(tab)).toBe('not-found')
    expect(await instance.giveBack(tab, null)).toBe('not-found')
    expect(await instance.picture(tab)).toBe('not-found')
    await stopping
  })

  it('does nothing to a tab once the seat tripwire is touched, before its browser has ended', async () => {
    const { fake, instance, tab } = await world()
    fake.trip('window-shown')
    expect(await instance.hide(tab)).toBe('not-found')
    expect(await instance.picture(tab)).toBe('not-found')
  })

  it('answers not found when the tab goes while the person waits for it', async () => {
    const { instance, tab } = await world()
    const giving = instance.giveBack(tab, null)
    void instance.release('a')
    expect(await giving).toBe('not-found')
  })

  it('tells who listens when its browser ends', async () => {
    const { fake, instance } = await world()
    let heard = 0
    instance.onChange(() => {
      heard += 1
    })
    fake.crash()
    await new Promise(resolve => setImmediate(resolve))
    expect(heard).toBeGreaterThan(0)
  })

  it('gives a tab held for a card back only for the card it asked about, once that card waits no more', async () => {
    const { instance, tab, hold } = await world()
    await instance.give('a', { tab, token: 't1' })
    expect(await instance.giveBack(tab, null)).toEqual({ ask: 't1' })
    await instance.takeBack('a', { tab, token: 't1' })
    await instance.give('a', { tab, token: 't2' })
    expect(await instance.giveBack(tab, { token: 't1', waits: 'no' })).toBe('card-waits')
    expect(await hold()).toEqual({ holder: 'person', window: 'hidden', why: 'card', token: 't2' })
    expect(await instance.giveBack(tab, null)).toEqual({ ask: 't2' })
    expect(await instance.giveBack(tab, { token: 't2', waits: 'no' })).toBe('returned')
    expect(await hold()).toEqual({ holder: 'agent' })
  })

  it('gives the person a picture of the tab whoever holds it, and moves nothing', async () => {
    const { instance, tab, hold } = await world()
    const seen = await instance.picture(tab)
    expect(seen).toMatchObject({
      info: { tab, url: `${FAKE_SITE_ORIGIN}/form`, hold: { holder: 'agent' } },
      frame: { tab, image: { mediaType: 'image/png' } },
    })
    expect(await hold()).toEqual({ holder: 'agent' })
    await instance.give('a', { tab, token: 't1' })
    expect(await instance.picture(tab)).toMatchObject({ info: { hold: { why: 'card' } } })
    expect(await hold()).toMatchObject({ holder: 'person', why: 'card', token: 't1' })
  })

  it('keeps the shot a step by position stands on when the person looks at the tab', async () => {
    const { fake, instance, tab } = await world('/board')
    expect(await instance.shot('a', { tab, scope: null, longSide: 800 })).toMatchObject({
      kind: 'done',
    })
    await instance.picture(tab)
    const acted = await instance.act('a', { tab, steps: [at(16, 30)] })
    expect(acted).toMatchObject({ kind: 'done', value: { outcomes: [{ kind: 'done' }] } })
    expect(fake.points()).toHaveLength(1)
  })

  it('tells who listens that its tabs may have changed, and stops once they stop listening', async () => {
    const { fake, instance, tab } = await world()
    let heard = 0
    const stop = instance.onChange(() => {
      heard += 1
    })
    const after = async (what: () => Promise<unknown> | void) => {
      const before = heard
      await what()
      return heard - before
    }
    expect(await after(() => instance.show(tab, 'yes'))).toBeGreaterThan(0)
    expect(await after(() => fake.personHides())).toBeGreaterThan(0)
    expect(await after(() => instance.giveBack(tab, null))).toBeGreaterThan(0)
    expect(await after(() => instance.release('a'))).toBeGreaterThan(0)
    stop()
    expect(
      await after(() =>
        instance.open('b', { tab: null, destination: { url: `${FAKE_SITE_ORIGIN}/form` } }),
      ),
    ).toBe(0)
  })

  it('says nothing changed after a read: whoever reads again at each change is not asked to read again', async () => {
    const { instance, tab } = await world()
    let heard = 0
    instance.onChange(() => {
      heard += 1
    })
    const after = async (what: () => Promise<unknown>) => {
      const before = heard
      await what()
      return heard - before
    }
    expect(await after(() => instance.picture(tab))).toBe(0)
    expect(
      await after(() => instance.read('a', { tab, what: 'text', scope: null, cursor: null })),
    ).toBe(0)
    expect(await after(() => instance.find('a', { tab, query: 'Name', role: null }))).toBe(0)
    expect(await after(() => instance.shot('a', { tab, scope: null, longSide: 800 }))).toBe(0)
    expect(await after(() => instance.signInFacts('a', { tab }))).toBe(0)
    expect(await after(() => instance.tabs('a', { close: null }))).toBe(0)
    expect(await after(() => instance.act('a', { tab, steps: [at(16, 30)] }))).toBeGreaterThan(0)
  })
})
