import { describe, expect, it, vi } from 'vitest'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type PageNews,
  type TabSight,
} from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  NO_SECRETS,
  NO_TENANT_IDENTITY,
  type FakeLive,
} from '@omne-harness/browser/testing'

const ROOM = { width: 800, height: 600, pixels: 1600 }
const url = `${FAKE_SITE_ORIGIN}/form`
const face = (title: string): PageNews => ({
  kind: 'face',
  face: { url, title, loading: false, back: false, forward: false, width: 800, height: 600 },
})
const settled = () => new Promise(resolve => setImmediate(resolve))

async function world(tabsPerTenant = 3) {
  const fake = createFakeBrowserBackend()
  const instance = createBrowserInstance({
    tenantIdentity: NO_TENANT_IDENTITY,
    backend: fake.backend,
    lease: fake.lease,
    policy: { ...DEFAULT_BROWSER_POLICY, tabsPerTenant },
    clock: () => '2026-12-23T00:00:00.000Z',
    incarnation: 'watch',
    secrets: NO_SECRETS,
  })
  const page = await instance.open('a', { tab: null, destination: { url } })
  if (page.kind !== 'done') throw new Error(JSON.stringify(page))
  const { tab } = page.value
  const live = (at = 0): FakeLive => {
    const found = fake.live()[at]
    if (found === undefined) throw new Error('no such page')
    return found
  }
  const eye = (on = tab, pixels = ROOM.pixels) => {
    const leaving = new AbortController()
    const sights = instance.watch(on, { ...ROOM, pixels }, leaving.signal)
    if (sights === undefined) throw new Error('nothing to watch')
    const seen: TabSight[] = []
    const ended = (async () => {
      for (;;) {
        const next = await sights.next()
        if (next.done) return next.value
        seen.push(next.value)
      }
    })()
    return { sights, seen, ended, leave: () => leaving.abort() }
  }
  return { fake, instance, person: instance.person, tab, live, eye }
}

const drawn = (seen: readonly TabSight[]) =>
  seen.flatMap(each => (each.kind === 'picture' ? [each.picture.number] : []))
const kinds = (seen: readonly TabSight[]) => seen.map(({ kind }) => kind)

describe('watching a tab', () => {
  it('takes no picture while nobody watches, one stream for all who do, and stops with the last', async () => {
    const { live, eye } = await world()
    expect(live()).toMatchObject({ watched: undefined, looks: 0 })
    const one = eye()
    const other = eye(undefined, 900)
    expect(live()).toMatchObject({ watched: 1600, size: { width: 800, height: 600 } })
    live().draw()
    await settled()
    expect(drawn(one.seen)).toEqual([1])
    expect(drawn(other.seen)).toEqual([1])
    expect(live().seen).toEqual([1])
    one.leave()
    expect(await one.ended).toBe('closed')
    expect(live().watched).toBe(1600)
    other.leave()
    await other.ended
    expect(live().watched).toBeUndefined()
  })

  it('tells one who comes later where things stand, in the order they came, then every change', async () => {
    const { person, live, eye, tab } = await world()
    live().say(face('Before'))
    live().say({ kind: 'cursor', cursor: 'text' })
    live().say({ kind: 'asked', ask: 1, question: { kind: 'leave' } })
    live().say({ kind: 'asked', ask: 2, question: { kind: 'leave' } })
    live().say({ kind: 'settled', ask: 1 })
    const { seen } = eye()
    await settled()
    expect(kinds(seen)).toEqual(['held', 'face', 'cursor', 'asked'])
    expect(seen[0]).toEqual({ kind: 'held', hold: { holder: 'agent', locked: false } })
    expect(seen[3]).toMatchObject({ ask: 2 })
    await person.lock(tab)
    live().say(face('After'))
    await settled()
    expect(kinds(seen.slice(4))).toEqual(['held', 'face'])
    expect(seen[4]).toMatchObject({ hold: { locked: true } })
  })

  it('skips one who is behind to a picture that stands on its own, and never sends it one that does not', async () => {
    const { instance, live, tab } = await world()
    const leaving = new AbortController()
    const sights = instance.watch(tab, ROOM, leaving.signal)
    const next = async () => (await sights?.next())?.value
    expect(await next()).toMatchObject({ kind: 'held' })
    live().draw()
    live().draw()
    live().draw()
    const { looks } = live()
    live().draw()
    expect(live().looks).toBe(looks + 1)
    live().draw()
    expect(await next()).toMatchObject({
      kind: 'picture',
      picture: { number: 5, codec: 'avc1.640028' },
    })
    live().draw()
    expect(await next()).toMatchObject({ kind: 'picture', picture: { number: 6, codec: null } })
    expect(live().seen).toEqual([5, 6])
    leaving.abort()
    expect(await sights?.next()).toEqual({ done: true, value: 'closed' })
  })

  it('tells one who is behind the latest of what only the latest says, and every question', async () => {
    const { instance, live, tab } = await world()
    const sights = instance.watch(tab, ROOM, new AbortController().signal)
    for (const title of ['1', '2', '3']) live().say(face(title))
    live().say({ kind: 'asked', ask: 1, question: { kind: 'leave' } })
    live().say({ kind: 'settled', ask: 1 })
    live().say(face('4'))
    const seen: TabSight[] = []
    for (let each = 0; each < 4; each += 1) seen.push((await sights?.next())?.value as TabSight)
    expect(kinds(seen)).toEqual(['held', 'asked', 'settled', 'face'])
    expect(seen[3]).toEqual(face('4'))
  })

  it('ends with the tab, and there is nothing to watch of one that is gone', async () => {
    const closing = [
      ({ instance, tab }: Awaited<ReturnType<typeof world>>) => instance.tabs('a', { close: tab }),
      ({ instance, tab }: Awaited<ReturnType<typeof world>>) => instance.closeForPerson(tab),
      ({ instance }: Awaited<ReturnType<typeof world>>) => instance.release('a'),
      ({ fake }: Awaited<ReturnType<typeof world>>) => fake.crash(),
      ({ live }: Awaited<ReturnType<typeof world>>) => live().say({ kind: 'closed' }),
    ]
    for (const close of closing) {
      const w = await world()
      const { ended } = w.eye()
      await close(w)
      expect(await ended).toBe('closed')
      expect(w.instance.watch(w.tab, ROOM, new AbortController().signal)).toBeUndefined()
    }
  })

  it('keeps a tab somebody watches from the sweep, and counts its rest from when they left', async () => {
    vi.useFakeTimers()
    try {
      const { instance, eye } = await world()
      const { leave } = eye()
      await vi.advanceTimersByTimeAsync(DEFAULT_BROWSER_POLICY.tabIdleMs * 3)
      expect(await instance.list()).toHaveLength(1)
      leave()
      await vi.advanceTimersByTimeAsync(DEFAULT_BROWSER_POLICY.tabIdleMs - 1)
      expect(await instance.list()).toHaveLength(1)
      await vi.advanceTimersByTimeAsync(2)
      expect(await instance.list()).toHaveLength(0)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the hands of the person in a page', () => {
  it('has the page ask the person only while they operate it', async () => {
    const { person, tab, live } = await world()
    expect(live().attended).toBe(false)
    await person.take(tab, null)
    expect(live().attended).toBe(true)
    await person.lock(tab)
    expect(live().attended).toBe(false)
    await person.unlock(tab)
    expect(live().attended).toBe(true)
    person.giveBack(tab, 'done')
    expect(live().attended).toBe(false)
  })

  it('does a batch sent again only once, and visits none but a web address', async () => {
    const { person, tab, live } = await world()
    await person.take(tab, null)
    const batch = { by: 'panel', number: 1, inputs: [{ act: 'key', key: 'a' }] } as const
    expect(await person.use(tab, batch)).toBe('done')
    expect(await person.use(tab, batch)).toBe('done')
    expect(live().used).toHaveLength(1)
    expect(await person.use(tab, { ...batch, by: 'other' })).toBe('done')
    expect(live().used).toHaveLength(2)
    expect(await person.use(tab, batch)).toBe('done')
    expect(live().used).toHaveLength(2)
    const visit = (to: string) =>
      person.use(tab, { by: 'panel', number: 2, inputs: [{ act: 'visit', url: to }] })
    expect(await visit('file:///etc/passwd')).toBe('invalid')
    expect(await visit('https://example.test/')).toBe('done')
    expect(live().used).toHaveLength(3)
    const part = { ask: 7, file: 0, name: 'a', part: 0, bytes: new Uint8Array([1]) }
    expect(await person.handFile(tab, part)).toBe('taken')
    expect(await person.answer(tab, 7, { text: 'yes' })).toBe('done')
    person.giveBack(tab, 'done')
    expect(await person.handFile(tab, part)).toBe('not-operating')
    expect(live().answers).toEqual([[7, { text: 'yes' }]])
  })

  it('opens a tab of the person in their hands, at an address or blank', async () => {
    const { instance, live } = await world()
    const open = (to: string | null) =>
      instance.openForPerson('b', { url: to, identity: 'session', returnAfterMs: null })
    expect(await open('about:config')).toMatchObject({ reason: 'invalidInput' })
    const opened = await open(url)
    if (opened.kind !== 'done') throw new Error('not opened')
    expect(live(1)).toMatchObject({ attended: true, used: [{ act: 'visit', url }] })
    expect((await open(null)).kind).toBe('done')
    expect(live(2).used).toEqual([])
    expect(await open(null)).toMatchObject({ reason: 'capacity' })
    expect(
      await instance.act('b', { tab: opened.value, steps: [{ do: 'press', key: 'Tab' }] }),
    ).toMatchObject({
      reason: 'conflict',
    })
    await instance.closeForPerson(opened.value)
    expect(await instance.list()).toHaveLength(2)
  })

  it('takes in a window a page opens for the person beside it, while there is room', async () => {
    const { fake, instance, person, tab } = await world(2)
    expect(fake.openWindow(0)).toBe(false)
    await person.take(tab, null)
    expect(fake.openWindow(0)).toBe(true)
    const listed = await instance.list()
    expect(listed.map(({ scope, hold }) => [scope, hold.holder])).toEqual([
      ['a', 'person'],
      ['a', 'person'],
    ])
    expect(fake.openWindow(0)).toBe(false)
    expect(fake.observe().openPages).toHaveLength(2)
    const second = listed[1]?.tab ?? tab
    expect(await person.use(second, { by: 'panel', number: 1, inputs: [] })).toBe('done')
    person.giveBack(second, 'done')
    expect(
      (await instance.read('a', { tab: second, what: 'text', scope: null, cursor: null })).kind,
    ).toBe('done')
  })
})
