import { describe, expect, it, vi } from 'vitest'
import { FLOOR_KEY, SETTLE_AFTER_MS, storedFloor, whenDrawn } from '../src/page/shell/floor.ts'
import { lockedLife, type PageLife } from '../src/page/shell/page-life.ts'

const ALICE = '{"organization":"org_1","account":"acc_alice"}'
const BOB = '{"organization":"org_1","account":"acc_bob"}'
const X1 = 'plugin:x@v1'
const X2 = 'plugin:x@v2'

function machine() {
  const kept = new Map<string, string>()
  const store = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  }
  /** One run of the page: what waits to settle is run by hand, as the time passing would. */
  const start = () => {
    const waiting = new Set<() => void>()
    const floor = storedFloor(
      () => store,
      run => {
        waiting.add(run)
        return () => void waiting.delete(run)
      },
    )
    const pass = (): void => {
      for (const run of waiting) {
        waiting.delete(run)
        run()
      }
    }
    return { floor, pass, waiting }
  }
  const strikes = (tenant = ALICE): number =>
    (JSON.parse(kept.get(`${FLOOR_KEY}:${tenant}`) ?? '{"strikes":0}') as { strikes: number })
      .strikes
  /** A run that loads what it had and stays up. */
  const good = (...fibers: string[]) => {
    const run = start()
    const risen = run.floor.rise(ALICE)
    for (const fiber of fibers) run.floor.want(ALICE, fiber)
    run.floor.settle(ALICE)
    run.pass()
    return risen
  }
  /** A run that goes down while what it wanted was being loaded. */
  const dying = (...fibers: string[]) => {
    const run = start()
    const risen = run.floor.rise(ALICE)
    for (const fiber of fibers) run.floor.want(ALICE, fiber)
    return risen
  }
  return { kept, store, start, strikes, good, dying }
}

describe('the floor of the page', () => {
  it('holds nothing back on the first start, and remembers what was wanted', () => {
    const m = machine()
    expect(m.good(X1)).toEqual({ want: [], held: false })
    expect(m.good()).toEqual({ want: [X1], held: false })
  })

  it('never holds back a page that keeps coming up, however often it is started', () => {
    const m = machine()
    for (let round = 0; round < 6; round += 1) expect(m.good(X1).held).toBe(false)
    expect(m.strikes()).toBe(0)
  })

  it('holds back what was wanted once the page went down twice in a row with it', () => {
    const m = machine()
    expect(m.dying(X1).held).toBe(false)
    expect(m.dying(X1).held).toBe(false)
    expect(m.start().floor.rise(ALICE)).toEqual({ want: [X1], held: true })
  })

  it('does not count a run that loaded nothing: the page was closed before it had read what to load', () => {
    const m = machine()
    m.good(X1)
    for (let round = 0; round < 4; round += 1) expect(m.dying().held).toBe(false)
    expect(m.strikes()).toBe(0)
  })

  it('does not count a run that only let something go', () => {
    const m = machine()
    m.good(X1)
    for (let round = 0; round < 3; round += 1) {
      const run = m.start()
      run.floor.rise(ALICE)
      run.floor.unwant(ALICE, 'plugin:gone@v0')
    }
    expect(m.strikes()).toBe(0)
  })

  it('counts from zero again after a run that stayed up', () => {
    const m = machine()
    m.dying(X1)
    m.good(X1)
    m.dying(X1)
    expect(m.start().floor.rise(ALICE).held).toBe(false)
    expect(m.strikes()).toBe(1)
  })

  it('keeps holding it back at every start, for as long as it is wanted', () => {
    const m = machine()
    m.dying(X1)
    m.dying(X1)
    for (let round = 0; round < 3; round += 1) {
      const run = m.start()
      expect(run.floor.rise(ALICE)).toEqual({ want: [X1], held: true })
      run.floor.settle(ALICE)
      run.pass()
    }
  })

  it('lets go once what it held is no longer wanted: the next version is loaded, and a run that stays up clears the count', () => {
    const m = machine()
    m.dying(X1)
    m.dying(X1)
    const run = m.start()
    expect(run.floor.rise(ALICE).held).toBe(true)
    run.floor.want(ALICE, X2)
    run.floor.unwant(ALICE, X1)
    run.floor.settle(ALICE)
    run.pass()
    expect(m.strikes()).toBe(0)
    expect(m.start().floor.rise(ALICE)).toEqual({ want: [X2], held: false })
  })

  it('counts a run as staying up only after the wait, and not when something new is wanted meanwhile', () => {
    const m = machine()
    m.dying(X1)
    const run = m.start()
    run.floor.rise(ALICE)
    run.floor.settle(ALICE)
    expect(m.strikes()).toBe(1)
    run.floor.want(ALICE, X2)
    expect(run.waiting.size).toBe(0)
    run.pass()
    expect(m.strikes()).toBe(1)
    run.floor.settle(ALICE)
    run.floor.settle(ALICE)
    expect(run.waiting.size).toBe(1)
    run.pass()
    expect(m.strikes()).toBe(0)
  })

  it('does not count a tenant who signs in again on the same page as a start', () => {
    const m = machine()
    m.dying(X1)
    const run = m.start()
    expect(run.floor.rise(ALICE).held).toBe(false)
    expect(run.floor.rise(ALICE).held).toBe(false)
    expect(run.floor.rise(ALICE)).toEqual({ want: [X1], held: false })
    expect(m.strikes()).toBe(1)
  })

  it('keeps one floor for each tenant', () => {
    const m = machine()
    m.dying(X1)
    m.dying(X1)
    const run = m.start()
    expect(run.floor.rise(BOB)).toEqual({ want: [], held: false })
    expect(run.floor.rise(ALICE).held).toBe(true)
  })

  it.each([
    ['is not JSON', '{'],
    ['is not a floor', '{"want":[],"strikes":0}'],
    ['names something that is not a name', '{"want":[1],"strikes":5,"loading":["p"]}'],
    ['marks a page by something that is not a name', '{"want":[],"strikes":5,"loading":[1]}'],
    ['counts in something that is not a number', '{"want":[],"strikes":"2","loading":["p"]}'],
  ])('starts from the ground when what was kept %s', (_name, text) => {
    const m = machine()
    m.kept.set(`${FLOOR_KEY}:${ALICE}`, text)
    expect(m.start().floor.rise(ALICE)).toEqual({ want: [], held: false })
    expect(m.strikes()).toBe(0)
  })

  it('works for this run when nothing can be kept', () => {
    const floor = storedFloor(() => {
      throw new Error('no storage here')
    })
    expect(floor.rise(ALICE)).toEqual({ want: [], held: false })
    floor.want(ALICE, X1)
    expect(floor.rise(ALICE)).toEqual({ want: [X1], held: false })
  })

  it('tells who listens each time everything wanted has an outcome, at once and not after the wait', () => {
    const m = machine()
    const run = m.start()
    let told = 0
    const stop = run.floor.outcomes(() => (told += 1))
    run.floor.rise(ALICE)
    run.floor.want(ALICE, X1)
    expect(told).toBe(0)
    run.floor.settle(ALICE)
    run.floor.settle(ALICE)
    expect(told).toBe(2)
    stop()
    run.floor.settle(ALICE)
    expect(told).toBe(2)
  })

  it('ignores what is said for a tenant it did not rise for', () => {
    const m = machine()
    const run = m.start()
    run.floor.want(ALICE, X1)
    run.floor.settle(ALICE)
    expect(run.waiting.size).toBe(0)
    expect(m.kept.size).toBe(0)
  })
})

/** Windows side by side on one storage; a window that went away is told apart by its life, as its lock would. */
function windows() {
  const m = machine()
  const open = new Set<string>()
  let opened = 0
  const start = async () => {
    const page = `w${String((opened += 1))}`
    const waiting = new Set<() => void>()
    const life: PageLife = {
      page,
      gone: async pages => {
        open.add(page)
        return pages.filter(each => !open.has(each))
      },
    }
    const floor = storedFloor(
      () => m.store,
      run => {
        waiting.add(run)
        return () => void waiting.delete(run)
      },
      life,
    )
    await floor.ready(ALICE)
    const risen = floor.rise(ALICE)
    return {
      risen,
      want: (...fibers: string[]) => fibers.forEach(fiber => floor.want(ALICE, fiber)),
      unwant: (fiber: string) => floor.unwant(ALICE, fiber),
      /** Everything wanted has an outcome, and the page stays up after it. */
      comesUp() {
        floor.settle(ALICE)
        for (const run of waiting) run()
        waiting.clear()
      },
      goes: () => void open.delete(page),
    }
  }
  const kept = () =>
    JSON.parse(m.kept.get(`${FLOOR_KEY}:${ALICE}`) ?? 'null') as {
      want: string[]
      strikes: number
      loading: string[]
    }
  return { start, kept }
}

describe('windows side by side', () => {
  it('does not count a window that is still loading: the second opened beside it, and reloaded, went down once', async () => {
    const w = windows()
    const first = await w.start()
    first.want(X1)
    const second = await w.start()
    expect(w.kept().strikes).toBe(0)
    second.want(X1)
    second.goes()
    const again = await w.start()
    expect(again.risen).toEqual({ want: [X1], held: false })
    expect(w.kept()).toEqual({ want: [X1], strikes: 1, loading: ['w1'] })
  })

  it('counts what went down twice in a row beside a window that is still loading, and holds it back', async () => {
    const w = windows()
    const first = await w.start()
    first.want(X1)
    for (let round = 0; round < 2; round += 1) {
      const doomed = await w.start()
      expect(doomed.risen.held).toBe(false)
      doomed.want(X1)
      doomed.goes()
    }
    expect((await w.start()).risen).toEqual({ want: [X1], held: true })
  })

  it('counts two windows that went away together as one time down', async () => {
    const w = windows()
    const both = [await w.start(), await w.start()]
    for (const each of both) each.want(X1)
    for (const each of both) each.goes()
    expect((await w.start()).risen.held).toBe(false)
    expect((await w.start()).risen.held).toBe(false)
    expect(w.kept()).toEqual({ want: [X1], strikes: 1, loading: [] })
  })

  it('leaves the mark of a window that is loading when another comes up, so that one going down still counts', async () => {
    const w = windows()
    const first = await w.start()
    const second = await w.start()
    first.want(X1)
    second.want(X1)
    first.comesUp()
    expect(w.kept().loading).toEqual(['w2'])
    second.goes()
    await w.start()
    expect(w.kept().strikes).toBe(1)
  })

  it('does not count a window that had come up when it went away', async () => {
    const w = windows()
    const first = await w.start()
    first.want(X1)
    first.comesUp()
    first.goes()
    await w.start()
    expect(w.kept()).toEqual({ want: [X1], strikes: 0, loading: [] })
  })

  it('a window that came up without what another is loading does not speak for it: the times down stay', async () => {
    const w = windows()
    const first = await w.start()
    first.want(X1)
    const doomed = await w.start()
    doomed.want(X1, X2)
    doomed.goes()
    const again = await w.start()
    again.want(X2)
    first.comesUp()
    expect(w.kept()).toEqual({ want: [X1, X2], strikes: 1, loading: ['w3'] })
    again.comesUp()
    expect(w.kept()).toEqual({ want: [X1, X2], strikes: 0, loading: [] })
  })

  it('keeps what every window wants: one letting go of its own leaves that of the others', async () => {
    const w = windows()
    const first = await w.start()
    const second = await w.start()
    first.want(X1)
    second.want(X2)
    first.unwant(X1)
    expect(w.kept().want).toEqual([X2])
  })
})

describe('how a page is told from one that is gone', () => {
  /** Locks as the browser keeps them: held until the page that holds them ends. */
  const browser = () => {
    const held = new Map<string, () => void>()
    const request = (name: string, hold: () => Promise<never>) => {
      held.set(name, () => undefined)
      return hold()
    }
    const query = async () => ({ held: [...held.keys()].map(name => ({ name })) })
    return { held, locks: { request, query } as unknown as Pick<LockManager, 'request' | 'query'> }
  }

  it('is by the lock it holds: from the first question on, for as long as it is there', async () => {
    const { held, locks } = browser()
    const [one, other] = [lockedLife(locks), lockedLife(locks)]
    expect(held.size).toBe(0)
    await other.gone([])
    expect(await one.gone([other.page, 'long-gone'])).toEqual(['long-gone'])
    held.delete(`omne.page:${other.page}`)
    expect(await one.gone([other.page])).toEqual([other.page])
  })

  it('takes every other page for gone where it cannot tell: no locks, none given, or no answer', async () => {
    const refuses = () => Promise.reject(new Error('no locks here'))
    const silent = { request: refuses, query: refuses } as unknown as LockManager
    expect(await lockedLife(undefined).gone(['a'])).toEqual(['a'])
    expect(await lockedLife(null).gone(['a'])).toEqual(['a'])
    expect(await lockedLife(silent).gone(['a'])).toEqual(['a'])
  })
})

describe('when a run counts as having come up', () => {
  it('is after the wait, and only if the page has drawn what it shipped with by then', () => {
    vi.useFakeTimers()
    try {
      let drawn = false
      let ran = 0
      const later = whenDrawn(() => drawn)
      later(() => (ran += 1))
      vi.advanceTimersByTime(SETTLE_AFTER_MS)
      expect(ran).toBe(0)
      drawn = true
      later(() => (ran += 1))
      vi.advanceTimersByTime(SETTLE_AFTER_MS - 1)
      expect(ran).toBe(0)
      vi.advanceTimersByTime(1)
      expect(ran).toBe(1)
      const cancel = later(() => (ran += 1))
      cancel()
      vi.advanceTimersByTime(SETTLE_AFTER_MS)
      expect(ran).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
