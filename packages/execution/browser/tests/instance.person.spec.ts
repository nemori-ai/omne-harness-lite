import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserStep } from '@omne-harness/browser-contract'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type BrowserBackend,
  type GivenBack,
  type Lapse,
} from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  NO_SECRETS,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

const MINUTE = 60_000
const PRESS: BrowserStep = { do: 'press', key: 'Tab' }

/** The backend, telling when a page has come to where it was sent. */
const telling = (backend: BrowserBackend, arrived: () => Promise<unknown>): BrowserBackend => ({
  async start(input) {
    const driver = await backend.start(input)
    if ('unavailable' in driver) return driver
    const open: typeof driver.open = async (identity, passes) => {
      const page = await driver.open(identity, passes)
      const go: typeof page.go = async destination => {
        const went = await page.go(destination)
        await arrived()
        return went
      }
      return new Proxy(page, {
        get: (target, name) => {
          const value: unknown = name === 'go' ? go : Reflect.get(target, name, target)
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
})

async function world(path = '/form', arrived: () => Promise<unknown> = async () => undefined) {
  const fake = createFakeBrowserBackend()
  const instance = createBrowserInstance({
    tenantIdentity: NO_TENANT_IDENTITY,
    backend: telling(fake.backend, arrived),
    lease: fake.lease,
    policy: DEFAULT_BROWSER_POLICY,
    clock: () => '2026-12-23T00:00:00.000Z',
    incarnation: 'person',
    secrets: NO_SECRETS,
  })
  const page = await instance.open('a', {
    tab: null,
    destination: { url: `${FAKE_SITE_ORIGIN}${path}` },
  })
  if (page.kind !== 'done') throw new Error(JSON.stringify(page))
  const { tab } = page.value
  const seen = async () => (await instance.list()).find(each => each.tab === tab)
  const act = (steps: readonly BrowserStep[]) => instance.act('a', { tab, steps })
  const give = (token: string, returnAfterMs: number | null = null) =>
    instance.give('a', { tab, token, returnAfterMs })
  return { fake, instance, person: instance.person, tab, seen, act, give }
}

let batches = 0
/** Whether what the person does now gets into the page. */
const reaches = async ({
  person,
  tab,
}: Pick<Awaited<ReturnType<typeof world>>, 'person' | 'tab'>) =>
  (await person.use(tab, {
    by: 'panel',
    number: (batches += 1),
    inputs: [{ act: 'text', text: 'a' }],
  })) === 'done'

const turn = () => new Promise(resolve => setImmediate(resolve))

describe('taking a tab over and locking it', () => {
  it('stops an act of many steps after the one on its way, says how far it got, and does not read the page again', async () => {
    const { fake, person, tab, act } = await world()
    const go = fake.holdPerforms()
    const acting = act(Array.from({ length: 20 }, () => PRESS))
    await turn()
    await turn()
    let stopped = false
    const taking = person.take(tab, null).then(answer => {
      stopped = true
      return answer
    })
    await turn()
    expect(stopped).toBe(false)
    expect(await reaches({ person, tab })).toBe(false)
    go()
    expect(await taking).toEqual({ scope: 'a', notice: `${tab}/1/taken` })
    expect(fake.performed()).toHaveLength(1)
    expect(await acting).toMatchObject({
      kind: 'done',
      value: {
        stopped: true,
        outcomes: [{ kind: 'done' }, { kind: 'refused', reason: 'stopped' }],
        appeared: [],
        events: [],
      },
    })
    expect(fake.performed()).toHaveLength(0)
  })

  it('never goes on with an act that was cut off, not even once the tab is back', async () => {
    const { fake, person, tab, act } = await world()
    const go = fake.holdPerforms()
    const acting = act([PRESS, PRESS, PRESS])
    await turn()
    await turn()
    const taking = person.take(tab, null)
    expect(person.giveBack(tab, 'done')).toEqual({
      scope: 'a',
      notice: `${tab}/2/returned`,
      reply: null,
    })
    go()
    await taking
    expect(await acting).toMatchObject({ value: { stopped: true } })
    expect(fake.performed()).toHaveLength(1)
    expect(await act([PRESS])).toMatchObject({ value: { outcomes: [{ kind: 'done' }] } })
  })

  it('refuses every command of the agent on a tab that is locked or with the person, reading included', async () => {
    const { instance, person, tab, act } = await world()
    const tries = async () => [
      await act([PRESS]),
      await instance.read('a', { tab, what: 'text', scope: null, cursor: null }),
      await instance.find('a', { tab, query: 'Name', role: null }),
      await instance.shot('a', { tab, scope: null, longSide: 800 }),
      await instance.open('a', { tab, destination: { go: 'reload' } }),
      await instance.signInFacts('a', { tab }),
      await instance.tabs('a', { close: tab }),
    ]
    await person.lock(tab)
    for (const each of await tries())
      expect(each).toEqual({
        kind: 'rejected',
        reason: 'conflict',
        why: 'the person locked the tab',
      })
    await person.take(tab, null)
    for (const each of await tries())
      expect(each).toEqual({ kind: 'rejected', reason: 'conflict', why: 'the person has the tab' })
    person.giveBack(tab, 'done')
    expect(await act([PRESS])).toMatchObject({ kind: 'done' })
  })

  it('tells the agent of a tab it may not use what it last knew of it, and the person what it is now', async () => {
    const { fake, instance, person, tab, seen } = await world()
    await person.take(tab, null)
    fake.moveAfter(1, 'http://elsewhere.test')
    expect(await instance.tabs('a', { close: null })).toMatchObject({
      value: [{ url: `${FAKE_SITE_ORIGIN}/form`, hold: { holder: 'person' } }],
    })
    expect(await seen()).toMatchObject({ scope: 'a', busy: false, hold: { operating: true } })
  })

  it('stays locked through a hand-off and its dead card; only the person unlocks', async () => {
    const { instance, person, tab, give, seen, act } = await world()
    await person.lock(tab)
    expect(await give('t1', MINUTE)).toMatchObject({ kind: 'done', value: { stopped: true } })
    expect((await seen())?.hold).toMatchObject({ holder: 'person', locked: true })
    expect(await instance.takeBack('a', { tab, token: 't1', answered: false })).toMatchObject({
      kind: 'rejected',
      reason: 'conflict',
    })
    expect(await person.unlock(tab)).toBe('unlocked')
    expect(await instance.takeBack('a', { tab, token: 't1', answered: false })).toMatchObject({
      kind: 'done',
      value: { events: [{ kind: 'person-used' }] },
    })
    expect(await act([PRESS])).toMatchObject({ value: { outcomes: [{ kind: 'done' }] } })
  })

  it('lets the person operate only after take over', async () => {
    const w = await world()
    expect(await reaches(w)).toBe(false)
    await w.give('t1')
    expect(await reaches(w)).toBe(false)
    expect(w.fake.live()[0]?.used).toEqual([])
    await w.person.take(w.tab, null)
    expect(await reaches(w)).toBe(true)
    await w.person.lock(w.tab)
    expect(await reaches(w)).toBe(false)
    expect(await w.person.answer(w.tab, 1, null)).toBe('not-operating')
    expect(w.fake.live()[0]?.used).toEqual([{ act: 'text', text: 'a' }])
  })

  it('gives a tab with a card back at once, and owes the card its answer until it was heard', async () => {
    const { instance, person, tab, give, seen } = await world()
    await give('t1')
    await person.take(tab, null)
    await person.lock(tab)
    const reply = { token: 't1', did: 'done', stopped: false }
    expect(person.giveBack(tab, 'done')).toEqual({ scope: 'a', notice: null, reply })
    expect((await seen())?.hold).toEqual({ holder: 'agent', locked: false })
    expect(person.giveBack(tab, 'cannot')).toMatchObject({ reply })
    await person.lock(tab)
    expect(await instance.takeBack('a', { tab, token: 't1', answered: true })).toMatchObject({
      kind: 'done',
      value: { stopped: true },
    })
    expect((await seen())?.hold).toEqual({ holder: 'agent', locked: true })
    expect(person.replied(tab, 't1', true)).toEqual({ scope: 'a', notice: `${tab}/3/locked` })
    expect(person.giveBack(tab, 'done')).toMatchObject({ reply: null })
  })

  it('says that a tab came back where nobody waits for the card, if the agent had stopped for it', async () => {
    const { person, tab, give } = await world()
    await person.take(tab, null)
    await give('t1')
    expect(person.giveBack(tab, 'done')).toMatchObject({ notice: null, reply: { stopped: true } })
    expect(person.replied(tab, 't1', false)).toEqual({ scope: 'a', notice: `${tab}/3/returned` })
  })

  it('takes no lock off with "I cannot", and nothing from a person who is at it when the card is dead', async () => {
    const { instance, person, tab, give, seen } = await world()
    await give('t1')
    await person.lock(tab)
    person.giveBack(tab, 'cannot')
    expect((await seen())?.hold).toEqual({ holder: 'agent', locked: true })
    await person.unlock(tab)
    await give('t2')
    await person.take(tab, null)
    expect(await instance.takeBack('a', { tab, token: 't2', answered: false })).toMatchObject({
      reason: 'conflict',
    })
    expect((await seen())?.hold).toMatchObject({ holder: 'person', operating: true, token: null })
  })

  it('names what the agent is to be told, by the same name until it was heard', async () => {
    const { person, tab } = await world()
    const taken = { scope: 'a', notice: `${tab}/1/taken` }
    expect(await person.take(tab, null)).toEqual(taken)
    person.heard(tab, 'another', true)
    expect(await person.take(tab, null)).toEqual(taken)
    person.heard(tab, taken.notice, true)
    expect(await person.take(tab, null)).toEqual({ scope: 'a', notice: null })
    const back = { scope: 'a', notice: `${tab}/2/returned`, reply: null }
    expect(person.giveBack(tab, 'done')).toEqual(back)
    expect(person.giveBack(tab, 'done')).toEqual(back)
    person.heard(tab, back.notice, false)
    expect(person.giveBack(tab, 'done')).toEqual({ ...back, notice: null })
    expect(await person.lock(tab)).toEqual({ scope: 'a', notice: `${tab}/3/locked` })
  })

  it('says a page the agent went to was not read when the person takes it the moment it is there', async () => {
    let arrived: () => Promise<unknown> = async () => undefined
    const { instance, person, tab } = await world('/form', () => arrived())
    arrived = () => person.take(tab, null)
    const going = instance.open('a', { tab, destination: { url: `${FAKE_SITE_ORIGIN}/form` } })
    expect(await going).toMatchObject({ kind: 'done', value: { tab, outline: [], stopped: true } })
  })

  it('tells the agent nothing of a lock on a tab the person has, nor of a person when a tab it has is given back', async () => {
    const { person, tab, act } = await world()
    expect(person.giveBack(tab, 'done')).toEqual({ scope: 'a', notice: null, reply: null })
    expect(await act([PRESS])).toMatchObject({ value: { events: [] } })
    const taken = await person.take(tab, null)
    if (taken === 'not-found' || taken.notice === null) throw new Error('nothing to tell')
    person.heard(tab, taken.notice, true)
    expect(await person.lock(tab)).toEqual({ scope: 'a', notice: null })
  })

  it('tells an agent of a tab that came back unless it is known not to have been at work', async () => {
    const { person, tab } = await world()
    const taken = await person.take(tab, null)
    const back = { scope: 'a', notice: `${tab}/2/returned`, reply: null }
    expect(person.giveBack(tab, 'done')).toEqual(back)
    if (taken === 'not-found' || taken.notice === null) throw new Error('nothing to tell')
    person.heard(tab, taken.notice, true)
    expect(person.giveBack(tab, 'done')).toEqual(back)
    const again = async () => {
      const told = await person.take(tab, null)
      if (told === 'not-found' || told.notice === null) throw new Error('nothing to tell')
      person.heard(tab, told.notice, false)
      const { notice } = person.giveBack(tab, 'done') as GivenBack
      return notice
    }
    const told = await again()
    expect(told).toBe(`${tab}/4/returned`)
    person.heard(tab, told!, false)
    expect(await again()).toBeNull()
  })

  it('finds no tab once the holder let go, the tripwire was touched or its scope was released', async () => {
    const gone = async (after: (w: Awaited<ReturnType<typeof world>>) => unknown) => {
      const w = await world()
      const ending = after(w)
      expect(await w.person.take(w.tab, null)).toBe('not-found')
      expect(await w.person.lock(w.tab)).toBe('not-found')
      expect(await w.person.unlock(w.tab)).toBe('not-found')
      expect(w.person.giveBack(w.tab, 'done')).toBe('not-found')
      expect(await reaches(w)).toBe(false)
      await ending
    }
    await gone(({ instance }) => instance.stop())
    await gone(({ fake }) => fake.trip('window-shown'))
    await gone(({ instance }) => instance.release('a'))
  })

  it('keeps a tab that is locked or with the person from the sweep of idle tabs', async () => {
    vi.useFakeTimers()
    try {
      const { person, tab, seen } = await world()
      await person.lock(tab)
      await vi.advanceTimersByTimeAsync(DEFAULT_BROWSER_POLICY.tabIdleMs * 2)
      expect(await seen()).toBeDefined()
      await person.unlock(tab)
      await vi.advanceTimersByTimeAsync(DEFAULT_BROWSER_POLICY.tabIdleMs * 2)
      expect(await seen()).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('tells who listens at every change of a hold, and nothing after a read', async () => {
    const { instance, person, tab } = await world()
    let heard = 0
    instance.onChange(() => (heard += 1))
    const after = async (what: () => unknown) => {
      const before = heard
      await what()
      return heard - before
    }
    expect(await after(() => person.take(tab, null))).toBe(1)
    expect(await after(() => person.lock(tab))).toBe(1)
    expect(await after(() => person.unlock(tab))).toBe(1)
    expect(await after(() => person.giveBack(tab, 'done'))).toBe(1)
    expect(await after(() => instance.list())).toBe(0)
    expect(await after(() => instance.tabs('a', { close: null }))).toBe(0)
    expect(await after(() => instance.find('a', { tab, query: 'Name', role: null }))).toBe(0)
  })
})

describe('a tab nobody touches', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  const lapses = (w: Awaited<ReturnType<typeof world>>, answer: () => boolean = () => true) => {
    const heard: Lapse[] = []
    w.person.onLapse(async lapse => {
      heard.push(lapse)
      return answer()
    })
    return heard
  }

  it('goes back to the agent after the time the tenant set, counted from the last touch', async () => {
    const w = await world()
    const heard = lapses(w)
    await w.person.take(w.tab, 30 * MINUTE)
    w.person.heard(w.tab, `${w.tab}/1/taken`, true)
    await vi.advanceTimersByTimeAsync(29 * MINUTE)
    expect(await reaches(w)).toBe(true)
    await vi.advanceTimersByTimeAsync(29 * MINUTE)
    expect(heard).toEqual([])
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(heard).toEqual([{ tab: w.tab, scope: 'a', token: null, notice: `${w.tab}/2/returned` }])
    expect((await w.seen())?.hold).toEqual({ holder: 'agent', locked: false })
    expect(await w.act([PRESS])).toMatchObject({ value: { events: [{ kind: 'person-used' }] } })
  })

  it('stays while it is locked, and its time starts anew when it is unlocked', async () => {
    const w = await world()
    const heard = lapses(w)
    await w.person.take(w.tab, MINUTE)
    await w.person.lock(w.tab)
    await vi.advanceTimersByTimeAsync(600 * MINUTE)
    expect(heard).toEqual([])
    await w.person.unlock(w.tab)
    await vi.advanceTimersByTimeAsync(MINUTE - 1)
    expect(heard).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(heard).toHaveLength(1)
  })

  it('never goes back by time when the tenant says never', async () => {
    const w = await world()
    const heard = lapses(w)
    await w.person.take(w.tab, null)
    await vi.advanceTimersByTimeAsync(100_000 * MINUTE)
    expect(heard).toEqual([])
    expect((await w.seen())?.hold).toMatchObject({ holder: 'person' })
  })

  it('has its card closed first, and tries again while it cannot be', async () => {
    const w = await world()
    let closes = false
    const heard = lapses(w, () => closes)
    await w.give('t1', MINUTE)
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect(heard).toEqual([{ tab: w.tab, scope: 'a', token: 't1', notice: null }])
    expect((await w.seen())?.hold).toMatchObject({ holder: 'person' })
    closes = true
    await vi.advanceTimersByTimeAsync(DEFAULT_BROWSER_POLICY.lapseRetryMs)
    expect(heard).toHaveLength(2)
    expect((await w.seen())?.hold).toEqual({ holder: 'agent', locked: false })
    expect(await w.act([PRESS])).toMatchObject({ value: { events: [{ kind: 'person-used' }] } })
  })

  it('is not taken from a person who locked it while its card was being closed', async () => {
    const w = await world()
    w.person.onLapse(async () => {
      await w.person.lock(w.tab)
      return true
    })
    await w.give('t1', MINUTE)
    await vi.advanceTimersByTimeAsync(MINUTE)
    expect((await w.seen())?.hold).toMatchObject({ holder: 'person', locked: true })
  })
})

describe('whether the agent is at work in a tab', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('holds between two things it does and ends once it rests, each told once', async () => {
    const { instance, person, tab, seen, act } = await world()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await seen()).toMatchObject({ busy: false })
    const told: boolean[] = []
    instance.onChange(() => void seen().then(at => told.push(at?.busy === true)))
    for (let step = 0; step < 3; step += 1) {
      await act([PRESS])
      await vi.advanceTimersByTimeAsync(1_500)
    }
    expect(await seen()).toMatchObject({ busy: true })
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await seen()).toMatchObject({ busy: false })
    expect([told[0], told.at(-1), told.filter(busy => !busy)]).toEqual([true, false, [false]])
    await act([PRESS])
    await person.take(tab, null)
    expect(await seen()).toMatchObject({ busy: false })
  })
})
