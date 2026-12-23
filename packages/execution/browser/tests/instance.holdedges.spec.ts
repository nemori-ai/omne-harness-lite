import { describe, expect, it } from 'vitest'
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
    clock: () => '2026-12-22T00:00:00.000Z',
    incarnation: 'first',
    secrets: NO_SECRETS,
  })
  const page = await instance.open('a', {
    tab: null,
    destination: { url: `${FAKE_SITE_ORIGIN}${path}` },
  })
  if (page.kind !== 'done') throw new Error(JSON.stringify(page))
  return { fake, instance, tab: page.value.tab }
}

describe('the hold edges of a tab', () => {
  it('takes back an agent-held tab without marking it used or changing its hold', async () => {
    const { instance, tab } = await world()
    expect(await instance.takeBack('a', { tab, token: 't1', answered: true })).toMatchObject({
      kind: 'done',
      value: { tab, events: [] },
    })
    expect(await instance.tabs('a', { close: null })).toMatchObject({
      value: [{ tab, hold: { holder: 'agent', locked: false } }],
    })
  })

  it('tells the next receipt the person used a tab given back, and nothing the page did meanwhile', async () => {
    const { instance, tab } = await world('/popup')
    await instance.act('a', {
      tab,
      steps: [{ do: 'click', on: { by: 'name', role: 'button', name: 'Open' } }],
    })
    await instance.give('a', { tab, token: 't1', returnAfterMs: null })
    expect(instance.person.giveBack(tab, { token: 't1', waits: 'no' })).toMatchObject({
      kind: 'returned',
    })
    expect(await instance.act('a', { tab, steps: [{ do: 'press', key: 'Tab' }] })).toMatchObject({
      kind: 'done',
      value: { events: [{ kind: 'person-used' }] },
    })
  })

  it('does not let a step by position use a shot taken before the person used the tab', async () => {
    const { instance, tab } = await world('/board')
    await instance.shot('a', { tab, scope: null, longSide: 800 })
    await instance.person.take(tab, null)
    instance.person.giveBack(tab, null)
    expect(
      await instance.act('a', {
        tab,
        steps: [{ do: 'click', on: { by: 'point', x: 16, y: 30 } }],
      }),
    ).toMatchObject({ value: { outcomes: [{ kind: 'refused', reason: 'no-shot' }] } })
  })

  it('keeps the shot a step by position stands on when the person only looks', async () => {
    const { fake, instance, tab } = await world('/board')
    await instance.shot('a', { tab, scope: null, longSide: 800 })
    await instance.list()
    await instance.act('a', { tab, steps: [{ do: 'click', on: { by: 'point', x: 16, y: 30 } }] })
    expect(fake.points()).toHaveLength(1)
  })
})
