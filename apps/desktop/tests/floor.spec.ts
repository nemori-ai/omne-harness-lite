import { describe, expect, it, vi } from 'vitest'
import { FLOOR_KEY, floorMarks, timesDown, type Mark } from '../src/page/shell/floor-marks.ts'
import { SETTLE_AFTER_MS, storedFloor, whenDrawn } from '../src/page/shell/floor.ts'
import { lockedLife, LOCKS_ANSWER_WITHIN_MS, type PageLife } from '../src/page/shell/page-life.ts'

const ALICE = '{"organization":"org_1","account":"acc_alice"}'
const BOB = '{"organization":"org_1","account":"acc_bob"}'
const X1 = 'plugin:x@v1'
const X2 = 'plugin:x@v2'

function machine() {
  const kept = new Map<string, string>()
  const store = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
    removeItem: (key: string) => void kept.delete(key),
    key: (at: number) => [...kept.keys()][at] ?? null,
    get length() {
      return kept.size
    },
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
  const marks = floorMarks(() => store)
  /** How often it went down in a row, were every page that left a mark gone. */
  const strikes = (): number => timesDown(marks.read(ALICE)).strikes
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
  return { kept, marks, store, start, strikes, good, dying }
}

describe('the floor of the page', () => {
  it('holds nothing back on the first start; one that came up leaves nothing, one that went down leaves what it wanted', () => {
    const m = machine()
    expect(m.good(X1)).toEqual({ want: [], held: false })
    expect(m.kept.size).toBe(0)
    expect(m.dying(X1, X2)).toEqual({ want: [], held: false })
    expect(m.start().floor.rise(ALICE)).toEqual({ want: [X1, X2], held: false })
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
    expect(m.start().floor.rise(ALICE)).toEqual({ want: [], held: false })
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
    expect(m.strikes()).toBe(2)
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

  it('does not hold back the new version of what it held for a tenant who signs in again on the same page', () => {
    const m = machine()
    m.dying(X1)
    m.dying(X1)
    const run = m.start()
    expect(run.floor.rise(ALICE)).toEqual({ want: [X1], held: true })
    run.floor.want(ALICE, X2)
    run.floor.unwant(ALICE, X1)
    run.floor.settle(ALICE)
    run.pass()
    expect(run.floor.rise(ALICE)).toEqual({ want: [X2], held: false })
  })

  it('still holds what it held for a tenant who signs in again on the same page, and only that', () => {
    const m = machine()
    m.dying(X1)
    m.dying(X1)
    const run = m.start()
    run.floor.rise(ALICE)
    run.floor.settle(ALICE)
    run.pass()
    expect(run.floor.rise(ALICE)).toEqual({ want: [X1], held: true })
    run.floor.want(ALICE, 'plugin:y@v1')
    run.floor.settle(ALICE)
    run.pass()
    expect(run.floor.rise(ALICE)).toEqual({ want: [X1], held: true })
  })

  it('holds back only what was wanted the last time it went down, not what an earlier one wanted besides', () => {
    const m = machine()
    m.dying(X1, 'plugin:y@v1')
    const run = m.start()
    run.floor.rise(ALICE)
    run.floor.want(ALICE, X1)
    run.floor.unwant(ALICE, 'plugin:y@v1')
    expect(m.start().floor.rise(ALICE)).toEqual({ want: [X1], held: true })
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
    ['is not a mark', '{"want":["x"]}'],
    ['names something that is not a name', '{"want":[1],"after":[]}'],
    ['came after something that is not a page', '{"want":["x"],"after":[1]}'],
  ])('takes no count from a mark that %s', (_name, text) => {
    const m = machine()
    m.kept.set(`${FLOOR_KEY}:${ALICE}:p`, text)
    expect(m.start().floor.rise(ALICE)).toEqual({ want: [], held: false })
  })

  it('works for this run when nothing can be kept', () => {
    const floor = storedFloor(() => {
      throw new Error('no storage here')
    })
    expect(floor.rise(ALICE)).toEqual({ want: [], held: false })
    floor.want(ALICE, X1)
    expect(floor.rise(ALICE)).toEqual({ want: [X1], held: false })
  })

  it('goes on with this run when the storage stops taking what is written: it comes up, and leaves nothing that counts as going down', () => {
    const m = machine()
    m.dying(X1)
    const run = m.start()
    expect(run.floor.rise(ALICE)).toEqual({ want: [X1], held: false })
    run.floor.want(ALICE, X1)
    const full = vi.spyOn(m.store, 'setItem').mockImplementation(() => {
      throw new Error('the storage is full')
    })
    run.floor.want(ALICE, X2)
    expect(full).toHaveBeenCalled()
    expect(run.floor.rise(ALICE)).toEqual({ want: [X1, X2], held: false })
    run.floor.settle(ALICE)
    run.pass()
    expect(m.kept.size).toBe(0)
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

type Opening = Readonly<{ page: string; comesIn: () => Promise<Open> }>
type Open = Readonly<{
  risen: Readonly<{ want: readonly string[]; held: boolean }>
  want(...fibers: string[]): void
  unwant(fiber: string): void
  comesUp(): void
}>

/** Windows side by side on one storage. A window reads the marks as it opens and learns which pages are gone as it comes in, so others can do things in between. */
function windows() {
  const m = machine()
  const there = new Set<string>()
  let opened = 0
  const open = (): Opening => {
    const page = `w${String((opened += 1))}`
    const waiting = new Set<() => void>()
    let answer = (): void => undefined
    const life: PageLife = {
      page,
      gone: pages =>
        new Promise(done => (answer = () => done(pages.filter(each => !there.has(each))))),
    }
    const floor = storedFloor(
      () => m.store,
      run => {
        waiting.add(run)
        return () => void waiting.delete(run)
      },
      life,
    )
    there.add(page)
    const ready = floor.ready(ALICE)
    return {
      page,
      async comesIn() {
        answer()
        await ready
        return {
          risen: floor.rise(ALICE),
          want: (...fibers) => fibers.forEach(fiber => floor.want(ALICE, fiber)),
          unwant: fiber => floor.unwant(ALICE, fiber),
          comesUp() {
            floor.settle(ALICE)
            for (const run of waiting) run()
            waiting.clear()
          },
        }
      },
    }
  }
  const start = async () => {
    const opening = open()
    return { ...(await opening.comesIn()), goes: () => void there.delete(opening.page) }
  }
  const kept = (): Readonly<Record<string, Mark>> => Object.fromEntries(m.marks.read(ALICE))
  return { open, start, kept, strikes: m.strikes, goes: (page: string) => void there.delete(page) }
}

describe('windows side by side', () => {
  it('does not count a window that is still loading: the second opened beside it, and reloaded, went down once', async () => {
    const w = windows()
    const first = await w.start()
    first.want(X1)
    const second = await w.start()
    expect(second.risen).toEqual({ want: [], held: false })
    second.want(X1)
    second.goes()
    const again = await w.start()
    expect(again.risen).toEqual({ want: [X1], held: false })
    expect(Object.keys(w.kept())).toEqual(['w1', 'w2'])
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

  it('counts two windows that went away together as one time down, and holds back what both wanted once it happens again', async () => {
    const w = windows()
    for (const held of [false, false, true]) {
      const both = [await w.start(), await w.start()] as const
      expect(both.map(each => each.risen.held)).toEqual([held, held])
      both[0].want(X1)
      both[1].want(X2)
      for (const each of both) each.goes()
    }
    expect((await w.start()).risen.want).toEqual([X1, X2])
  })

  it('counts a page that is gone once when two windows open at the same moment and both see it', async () => {
    const w = windows()
    const gone = await w.start()
    gone.want(X1)
    gone.goes()
    const opening = [w.open(), w.open()] as const
    const both = [await opening[0].comesIn(), await opening[1].comesIn()] as const
    expect(both.map(each => each.risen)).toEqual(Array(2).fill({ want: [X1], held: false }))
    expect(w.strikes()).toBe(1)
  })

  it('leaves nothing of two windows that come up, in whatever order; one that goes down then still counts', async () => {
    const w = windows()
    const [first, second, third] = [await w.start(), await w.start(), await w.start()]
    for (const each of [first, second, third]) each.want(X1)
    first.comesUp()
    second.comesUp()
    expect(Object.keys(w.kept())).toEqual(['w3'])
    third.goes()
    expect((await w.start()).risen).toEqual({ want: [X1], held: false })
  })

  it('does not count a window that came up and went away while another was opening', async () => {
    const w = windows()
    const first = await w.start()
    first.want(X1)
    const opening = w.open()
    first.comesUp()
    first.goes()
    expect((await opening.comesIn()).risen).toEqual({ want: [], held: false })
  })

  it('a window that came up speaks for the times down it saw, and not for one after that', async () => {
    const w = windows()
    const gone = await w.start()
    gone.want(X1)
    gone.goes()
    const good = await w.start()
    good.want(X1)
    const doomed = await w.start()
    doomed.want(X1)
    doomed.goes()
    expect(w.strikes()).toBe(2)
    good.comesUp()
    expect((await w.start()).risen).toEqual({ want: [X1], held: false })
  })

  it('what one window wants is not what another wants: neither writes over the other', async () => {
    const w = windows()
    const first = await w.start()
    const second = await w.start()
    first.want(X1)
    second.want(X2)
    first.want(X2)
    first.unwant(X1)
    expect(w.kept()).toEqual({ w1: { want: [X2], after: [] }, w2: { want: [X2], after: [] } })
  })

  it('lets go in every window once one that held it came up without it', async () => {
    const w = windows()
    for (let round = 0; round < 2; round += 1) {
      const doomed = await w.start()
      doomed.want(X1)
      doomed.goes()
    }
    const both = [await w.start(), await w.start()] as const
    expect(both.map(each => each.risen.held)).toEqual([true, true])
    for (const each of both) {
      each.want(X2)
      each.unwant(X1)
      each.comesUp()
      expect(w.kept()).toEqual({})
    }
    expect((await w.start()).risen).toEqual({ want: [], held: false })
  })
})

type Does = 'opens' | `${'comes-in' | 'comes-up' | 'goes'} ${number}`

/** One way things can go, and what is true of it whatever the floor says: who went down while loading, and whether a window that came in after that came up. */
async function play(ways: readonly Does[]) {
  const w = windows()
  const openings: { opening: Opening; open?: Open; at?: number; up?: boolean; gone?: boolean }[] =
    []
  const downs: { at: number; answered: boolean }[] = []
  const faults: string[] = []
  for (const [at, way] of ways.entries()) {
    if (way === 'opens') {
      openings.push({ opening: w.open() })
      continue
    }
    const [does, which] = way.split(' ') as [string, string]
    const one = openings[Number(which)]
    if (one === undefined) throw new Error(way)
    if (does === 'comes-in') {
      one.open = await one.opening.comesIn()
      one.at = at
      const unanswered = downs.filter(each => !each.answered).length
      const { want, held } = one.open.risen
      if (want.length > 0 && unanswered === 0) faults.push(`${way}: nothing went down`)
      if (held && unanswered < 2) faults.push(`${way}: held after ${unanswered}`)
      one.open.want(X1)
    } else if (does === 'comes-up') {
      one.open?.comesUp()
      one.up = true
      for (const down of downs) if (down.at < (one.at ?? 0)) down.answered = true
    } else {
      w.goes(one.opening.page)
      one.gone = true
      if (one.open !== undefined && one.up !== true) downs.push({ at, answered: false })
    }
  }
  const next = openings.flatMap((one, index): Does[] => {
    if (one.gone === true) return []
    if (one.open === undefined) return [`comes-in ${index}`, `goes ${index}`]
    return one.up === true ? [`goes ${index}`] : [`comes-up ${index}`, `goes ${index}`]
  })
  const live = openings.filter(one => one.gone !== true).length
  return { w, faults, next: live < 3 ? ['opens' as const, ...next] : next }
}

describe('every way up to three windows can open, come in, come up and go, seven steps deep', () => {
  it('never counts what did not go down, nor one time twice; one that always goes down is held at the third start at the latest; one that comes up after all of them clears the count', async () => {
    const faults: string[] = []
    let played = 0
    const walk = async (ways: readonly Does[]): Promise<void> => {
      const { w, next, ...found } = await play(ways)
      played += 1
      faults.push(...found.faults.map(fault => `${ways.join(', ')}: ${fault}`))
      if (ways.length < 7) {
        for (const way of next) await walk([...ways, way])
        return
      }
      const held: boolean[] = []
      for (let round = 0; round < 3; round += 1) {
        const doomed = await w.start()
        held.push(doomed.risen.held)
        doomed.want(X1)
        doomed.goes()
      }
      if (held[2] !== true) faults.push(`${ways.join(', ')}: not held after going down twice`)
      const good = await w.start()
      good.unwant(X1)
      good.comesUp()
      if ((await w.start()).risen.want.length > 0) faults.push(`${ways.join(', ')}: not cleared`)
    }
    await walk([])
    expect(faults).toEqual([])
    expect(played).toBeGreaterThan(1000)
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

  it('takes every other page for gone where there are no locks, or the browser refuses', async () => {
    const refuses = () => Promise.reject(new Error('no locks here'))
    const refusing = { request: refuses, query: refuses } as unknown as LockManager
    for (const locks of [undefined, null, refusing])
      expect(await lockedLife(locks).gone(['a'])).toEqual(['a'])
  })

  it.each(['request', 'query'] as const)(
    'takes every other page for gone once %s has not answered in time, and what it says later changes nothing',
    async silent => {
      vi.useFakeTimers()
      try {
        const { held, locks } = browser()
        held.set('omne.page:a', () => undefined)
        let late = (): void => undefined
        const waits = (...given: [never, never]) =>
          new Promise(
            done => (late = () => done((locks[silent] as (...of: never[]) => unknown)(...given))),
          )
        const asked = lockedLife({ ...locks, [silent]: waits }).gone(['a'])
        let said: readonly string[] | undefined
        void asked.then(pages => (said = pages))
        await vi.advanceTimersByTimeAsync(LOCKS_ANSWER_WITHIN_MS - 1)
        expect(said).toBeUndefined()
        await vi.advanceTimersByTimeAsync(1)
        expect(said).toEqual(['a'])
        late()
        await vi.advanceTimersByTimeAsync(LOCKS_ANSWER_WITHIN_MS)
        expect(await asked).toEqual(['a'])
      } finally {
        vi.useRealTimers()
      }
    },
  )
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
