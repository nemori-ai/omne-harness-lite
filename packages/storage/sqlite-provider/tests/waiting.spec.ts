import { describe, expect, it, vi } from 'vitest'
import { WaitingQueue, type Acquired, type Fit, type Resource } from '../src/waiting.ts'
import { advance } from './gate.ts'

type Need = Readonly<{ domain: string; share: string; bytes: number }>

function world(limits = { perDomain: 2, global: 2 }) {
  const held = new Map<string, number>()
  let count = 0
  let bytes = 0
  let peak = 0
  const resource: Resource<Need> = {
    fit: (need): Fit => {
      if ((held.get(need.domain) ?? 0) >= 1) return 'domain'
      return count < 2 && bytes + need.bytes <= 2 ? 'fits' : 'global'
    },
    take: need => {
      held.set(need.domain, (held.get(need.domain) ?? 0) + 1)
      count += 1
      bytes += need.bytes
      peak = Math.max(peak, count)
      return () => {
        held.set(need.domain, (held.get(need.domain) ?? 1) - 1)
        count -= 1
        bytes -= need.bytes
      }
    },
  }
  const queue = new WaitingQueue(resource, limits)
  const outcomes = new Map<string, Acquired['kind']>()
  const releases = new Map<string, () => void>()
  const arrive = (name: string, domain: string, size = 1, waitMs = 10_000, signal?: AbortSignal) =>
    Promise.resolve(queue.acquire({ domain, share: '', bytes: size }, waitMs, signal)).then(
      acquired => {
        outcomes.set(name, acquired.kind)
        if (acquired.kind === 'granted') releases.set(name, acquired.release)
        return acquired
      },
    )
  const release = (name: string) => releases.get(name)?.()
  return { queue, arrive, release, outcomes, peak: () => peak }
}

const settle = (): Promise<void> => new Promise(resolve => setImmediate(resolve))

describe('WaitingQueue', () => {
  it('grants what fits at once, and the rest in arrival order as room comes back', async () => {
    const w = world()
    await w.arrive('a', 'd1')
    await w.arrive('b', 'd2')
    void w.arrive('c', 'd3')
    void w.arrive('d', 'd4')
    await settle()
    expect([w.outcomes.get('c'), w.outcomes.get('d')]).toEqual([undefined, undefined])
    w.release('a')
    await settle()
    expect([w.outcomes.get('c'), w.outcomes.get('d')]).toEqual(['granted', undefined])
    w.release('b')
    await settle()
    expect(w.outcomes.get('d')).toBe('granted')
  })

  it('a release grants only what the returned room fits (WithinCapacity)', async () => {
    const w = world({ perDomain: 2, global: 3 })
    await w.arrive('a', 'd1')
    await w.arrive('b', 'd2')
    for (const name of ['c', 'd', 'e']) void w.arrive(name, `x-${name}`)
    await settle()
    w.release('a')
    await settle()
    expect(['c', 'd', 'e'].map(name => w.outcomes.get(name))).toEqual([
      'granted',
      undefined,
      undefined,
    ])
    expect(w.peak()).toBe(2)
  })

  it('a waiter that a global bound blocks stops the scan: a later arrival does not overtake it (NoOvertake)', async () => {
    const w = world()
    await w.arrive('a', 'd1', 1)
    void w.arrive('c', 'd2', 2)
    await settle()
    void w.arrive('d', 'd3', 1)
    await settle()
    expect([w.outcomes.get('c'), w.outcomes.get('d')]).toEqual([undefined, undefined])
    w.release('a')
    await settle()
    expect([w.outcomes.get('c'), w.outcomes.get('d')]).toEqual(['granted', undefined])
  })

  it('a waiter that only its own domain blocks is skipped, and a later one of another domain goes on', async () => {
    const w = world()
    await w.arrive('a', 'd1')
    void w.arrive('b', 'd1')
    await settle()
    await w.arrive('c', 'd2')
    expect([w.outcomes.get('b'), w.outcomes.get('c')]).toEqual([undefined, 'granted'])
    w.release('a')
    await settle()
    expect(w.outcomes.get('b')).toBe('granted')
  })

  it('when a waiter leaves, the next one that fits is granted at once (NoIdleFit)', async () => {
    const w = world()
    await w.arrive('a', 'd1', 1)
    const abort = new AbortController()
    void w.arrive('c', 'd2', 2, 10_000, abort.signal)
    void w.arrive('d', 'd3', 1)
    await settle()
    expect(w.outcomes.get('d')).toBeUndefined()
    abort.abort()
    await settle()
    expect([w.outcomes.get('c'), w.outcomes.get('d')]).toEqual(['aborted', 'granted'])
  })

  it('a waiter whose deadline passes leaves with expired, and the next one is scanned at once', async () => {
    const w = world()
    await w.arrive('a', 'd1', 1)
    const expired = w.arrive('c', 'd2', 2, 20)
    void w.arrive('d', 'd3', 1)
    advance(19)
    await settle()
    expect(w.outcomes.get('c')).toBeUndefined()
    advance(1)
    expect((await expired).kind).toBe('expired')
    await settle()
    expect(w.outcomes.get('d')).toBe('granted')
  })

  it('waitMs 0 refuses what the first scan does not grant', async () => {
    const w = world()
    await w.arrive('a', 'd1')
    await w.arrive('b', 'd2')
    expect((await w.arrive('c', 'd3', 1, 0)).kind).toBe('expired')
    expect((await w.arrive('e', 'd1', 1, 0)).kind).toBe('expired')
  })

  it('the waiting list is bounded per domain and in all: one more is refused at once (Bounded)', async () => {
    const w = world({ perDomain: 1, global: 2 })
    await w.arrive('a', 'd1')
    await w.arrive('b', 'd2')
    void w.arrive('c', 'd1')
    await settle()
    expect((await w.arrive('e', 'd1')).kind).toBe('full')
    void w.arrive('f', 'd3')
    await settle()
    expect((await w.arrive('g', 'd4')).kind).toBe('full')
    expect([w.outcomes.get('c'), w.outcomes.get('f')]).toEqual([undefined, undefined])
  })

  it('a waiter that is granted leaves no timer and no abort listener behind', async () => {
    const w = world()
    await w.arrive('a', 'd1')
    await w.arrive('b', 'd2')
    const abort = new AbortController()
    const removed = vi.spyOn(abort.signal, 'removeEventListener')
    void w.arrive('c', 'd3', 1, 10_000, abort.signal)
    await Promise.resolve()
    expect(vi.getTimerCount()).toBe(1)
    w.release('a')
    await Promise.resolve()
    expect(w.outcomes.get('c')).toBe('granted')
    expect(vi.getTimerCount()).toBe(0)
    expect(removed).toHaveBeenCalledWith('abort', expect.any(Function))
  })

  it('an abort before the call is aborted, nothing taken', async () => {
    const abort = new AbortController()
    abort.abort()
    const w = world()
    expect((await w.arrive('a', 'd1', 1, 10_000, abort.signal)).kind).toBe('aborted')
    expect(w.peak()).toBe(0)
  })

  it('close ends every waiter with closing, and later arrivals too', async () => {
    const w = world()
    await w.arrive('a', 'd1')
    await w.arrive('b', 'd2')
    const waiting = w.arrive('c', 'd3')
    await settle()
    w.queue.close()
    expect((await waiting).kind).toBe('closing')
    expect((await w.arrive('d', 'd4')).kind).toBe('closing')
  })

  it('a release given twice returns the room once', async () => {
    const w = world()
    await w.arrive('a', 'd1')
    await w.arrive('b', 'd2')
    w.release('a')
    w.release('a')
    await w.arrive('c', 'd3')
    const fourth = w.arrive('d', 'd4', 1, 0)
    expect((await fourth).kind).toBe('expired')
  })
})

type Places = Readonly<{
  perShare: Readonly<Record<string, number>>
  perDomain: number
  global: number
}>

function shared(places: Places, limits = { perDomain: places.perDomain, global: places.global }) {
  const byFlow = new Map<string, number>()
  const byDomain = new Map<string, number>()
  let count = 0
  const flow = (need: Need): string => `${need.domain}/${need.share}`
  const resource: Resource<Need> = {
    fit: (need): Fit => {
      if ((byFlow.get(flow(need)) ?? 0) >= (places.perShare[need.share] ?? places.perDomain))
        return 'share'
      if ((byDomain.get(need.domain) ?? 0) >= places.perDomain) return 'domain'
      return count < places.global ? 'fits' : 'global'
    },
    take: need => {
      byFlow.set(flow(need), (byFlow.get(flow(need)) ?? 0) + 1)
      byDomain.set(need.domain, (byDomain.get(need.domain) ?? 0) + 1)
      count += 1
      return () => {
        byFlow.set(flow(need), (byFlow.get(flow(need)) ?? 1) - 1)
        byDomain.set(need.domain, (byDomain.get(need.domain) ?? 1) - 1)
        count -= 1
      }
    },
  }
  const queue = new WaitingQueue(resource, limits)
  const outcomes = new Map<string, Acquired['kind']>()
  const order: string[] = []
  const releases = new Map<string, () => void>()
  const arrive = (
    name: string,
    share: string,
    domain = 'd1',
    signal?: AbortSignal,
    waitMs = 10_000,
  ) =>
    Promise.resolve(queue.acquire({ domain, share, bytes: 1 }, waitMs, signal)).then(acquired => {
      outcomes.set(name, acquired.kind)
      if (acquired.kind === 'granted') {
        order.push(name)
        releases.set(name, acquired.release)
      }
      return acquired
    })
  const release = (name: string) => releases.get(name)?.()
  return { arrive, release, outcomes, order }
}

describe('WaitingQueue: the shares of a domain take turns', () => {
  it('serves the share that waits, not the next request of the share that was just served (FairTurn)', async () => {
    const w = shared({ perShare: {}, perDomain: 3, global: 9 })
    for (const name of ['a1', 'a2', 'a3']) await w.arrive(name, 'A')
    void w.arrive('a4', 'A')
    void w.arrive('a5', 'A')
    void w.arrive('b1', 'B')
    await settle()
    w.release('a1')
    await settle()
    w.release('a2')
    await settle()
    w.release('a3')
    await settle()
    expect(w.order.slice(3)).toEqual(['a4', 'b1', 'a5'])
  })

  it('keeps arrival order within one share', async () => {
    const w = shared({ perShare: {}, perDomain: 1, global: 9 }, { perDomain: 3, global: 9 })
    await w.arrive('a1', 'A')
    for (const name of ['a2', 'a3', 'a4']) void w.arrive(name, 'A')
    await settle()
    for (const name of ['a1', 'a2', 'a3']) {
      w.release(name)
      await settle()
    }
    expect(w.order).toEqual(['a1', 'a2', 'a3', 'a4'])
  })

  it('passes a share that holds all its places: a later share takes the free place of the domain', async () => {
    const w = shared({ perShare: { B: 1 }, perDomain: 3, global: 9 })
    await w.arrive('b1', 'B')
    void w.arrive('b2', 'B')
    await settle()
    await w.arrive('a1', 'A')
    expect([w.outcomes.get('b2'), w.outcomes.get('a1')]).toEqual([undefined, 'granted'])
    w.release('b1')
    await settle()
    expect(w.outcomes.get('b2')).toBe('granted')
  })

  it('a share that was passed keeps its place in the turns', async () => {
    const w = shared({ perShare: { B: 1 }, perDomain: 2, global: 9 }, { perDomain: 3, global: 9 })
    await w.arrive('b1', 'B')
    await w.arrive('a1', 'A')
    void w.arrive('b2', 'B')
    void w.arrive('a2', 'A')
    await settle()
    w.release('a1')
    await settle()
    expect(w.order).toEqual(['b1', 'a1', 'a2'])
    w.release('b1')
    await settle()
    w.release('a2')
    await settle()
    expect(w.order).toEqual(['b1', 'a1', 'a2', 'b2'])
  })

  it('takes turns across domains for the global places', async () => {
    const w = shared({ perShare: {}, perDomain: 2, global: 1 }, { perDomain: 2, global: 4 })
    await w.arrive('a1', 'A', 'd1')
    void w.arrive('a2', 'A', 'd1')
    void w.arrive('a3', 'A', 'd1')
    void w.arrive('c1', 'C', 'd2')
    await settle()
    for (const name of ['a1', 'a2', 'c1']) {
      w.release(name)
      await settle()
    }
    expect(w.order).toEqual(['a1', 'a2', 'c1', 'a3'])
  })
})

describe('WaitingQueue: a waiter that leaves', () => {
  it('leaves the later waiters of its share in the list: they are granted when room comes back', async () => {
    const w = shared({ perShare: {}, perDomain: 1, global: 9 }, { perDomain: 3, global: 9 })
    await w.arrive('a1', 'A')
    const abort = new AbortController()
    const leaving = w.arrive('a2', 'A', 'd1', abort.signal)
    void w.arrive('a3', 'A')
    await settle()
    abort.abort()
    expect((await leaving).kind).toBe('aborted')
    w.release('a1')
    await settle()
    expect(w.outcomes.get('a3')).toBe('granted')
  })
})

describe('WaitingQueue: a full list makes room for a short share', () => {
  const full = () => shared({ perShare: {}, perDomain: 3, global: 9 })

  it('sends away the newest waiter of the longest share of the domain, and lets the newcomer wait (LightKept)', async () => {
    const w = full()
    for (const name of ['a1', 'a2', 'a3']) await w.arrive(name, 'A')
    const waits = ['a4', 'a5', 'a6'].map(name => w.arrive(name, 'A'))
    await settle()
    void w.arrive('b1', 'B')
    expect((await waits[2])?.kind).toBe('full')
    expect(['a4', 'a5', 'b1'].map(name => w.outcomes.get(name))).toEqual([
      undefined,
      undefined,
      undefined,
    ])
    w.release('a1')
    await settle()
    w.release('a2')
    await settle()
    expect(w.order.slice(3)).toEqual(['a4', 'b1'])
  })

  it('a zero-wait request expires without evicting an existing waiter when full', async () => {
    const w = full()
    for (const name of ['a1', 'a2', 'a3']) await w.arrive(name, 'A')
    for (const name of ['a4', 'a5', 'a6']) void w.arrive(name, 'A')
    await settle()
    expect((await w.arrive('b0', 'B', 'd1', undefined, 0)).kind).toBe('expired')
    expect(['a4', 'a5', 'a6'].map(name => w.outcomes.get(name))).toEqual([
      undefined,
      undefined,
      undefined,
    ])
  })

  it('refuses the newcomer of the share that fills the list', async () => {
    const w = full()
    for (const name of ['a1', 'a2', 'a3']) await w.arrive(name, 'A')
    for (const name of ['a4', 'a5', 'a6']) void w.arrive(name, 'A')
    await settle()
    expect((await w.arrive('a7', 'A')).kind).toBe('full')
    expect(['a4', 'a5', 'a6'].map(name => w.outcomes.get(name))).toEqual([
      undefined,
      undefined,
      undefined,
    ])
  })

  it('refuses the newcomer when its share is one waiter shorter than the longest: nobody is sent away for it', async () => {
    const w = full()
    for (const name of ['a1', 'a2', 'a3']) await w.arrive(name, 'A')
    void w.arrive('a4', 'A')
    void w.arrive('a5', 'A')
    void w.arrive('b1', 'B')
    await settle()
    expect((await w.arrive('b2', 'B')).kind).toBe('full')
    expect(['a4', 'a5', 'b1'].map(name => w.outcomes.get(name))).toEqual([
      undefined,
      undefined,
      undefined,
    ])
  })

  it('when the list is full in all, the longest share of any domain gives way', async () => {
    const w = shared({ perShare: {}, perDomain: 1, global: 9 }, { perDomain: 3, global: 3 })
    await w.arrive('a1', 'A', 'd1')
    const waits = ['a2', 'a3', 'a4'].map(name => w.arrive(name, 'A', 'd1'))
    await settle()
    await w.arrive('c1', 'C', 'd2')
    expect((await waits[2])?.kind).toBe('full')
    expect(w.outcomes.get('c1')).toBe('granted')
  })

  it('gives way from the longest share, not from the one that joined last', async () => {
    const w = full()
    for (const name of ['a1', 'a2', 'a3']) await w.arrive(name, 'A')
    void w.arrive('a4', 'A')
    const newest = w.arrive('a5', 'A')
    void w.arrive('b1', 'B')
    await settle()
    void w.arrive('c1', 'C')
    expect((await newest).kind).toBe('full')
    expect(['a4', 'b1', 'c1'].map(name => w.outcomes.get(name))).toEqual([
      undefined,
      undefined,
      undefined,
    ])
  })

  it('a full list of one domain does not send away a waiter of another domain', async () => {
    const w = shared({ perShare: {}, perDomain: 1, global: 9 }, { perDomain: 2, global: 9 })
    await w.arrive('z1', 'Z', 'd2')
    void w.arrive('z2', 'Z', 'd2')
    void w.arrive('z3', 'Z', 'd2')
    await w.arrive('a1', 'A', 'd1')
    void w.arrive('a2', 'A', 'd1')
    void w.arrive('b1', 'B', 'd1')
    await settle()
    expect((await w.arrive('c1', 'C', 'd1')).kind).toBe('full')
    expect(['z2', 'z3', 'a2', 'b1'].map(name => w.outcomes.get(name))).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
    ])
  })

  it('the waiter that was sent away is gone from the list: it takes no place later, and the count of the list is right', async () => {
    const w = shared({ perShare: {}, perDomain: 3, global: 9 }, { perDomain: 3, global: 4 })
    for (const name of ['a1', 'a2', 'a3']) await w.arrive(name, 'A')
    for (const name of ['a4', 'a5', 'a6']) void w.arrive(name, 'A')
    await settle()
    void w.arrive('b1', 'B')
    await settle()
    expect(w.outcomes.get('a6')).toBe('full')
    expect((await w.arrive('x1', 'X', 'd2')).kind).toBe('granted')
    expect(w.outcomes.get('a5')).toBeUndefined()
    for (const name of ['a1', 'a2', 'a3', 'a4', 'a5', 'b1', 'x1']) {
      w.release(name)
      await settle()
    }
    expect(w.order).toEqual(['a1', 'a2', 'a3', 'x1', 'a4', 'b1', 'a5'])
    const fresh = await Promise.all(['n1', 'n2', 'n3'].map(name => w.arrive(name, 'N')))
    expect(fresh.map(acquired => acquired.kind)).toEqual(['granted', 'granted', 'granted'])
  })

  it('the waiter that was sent away leaves no timer and no abort listener behind', async () => {
    const w = full()
    for (const name of ['a1', 'a2', 'a3']) await w.arrive(name, 'A')
    void w.arrive('a4', 'A')
    void w.arrive('a5', 'A')
    const abort = new AbortController()
    const removed = vi.spyOn(abort.signal, 'removeEventListener')
    const last = w.arrive('a6', 'A', 'd1', abort.signal)
    await Promise.resolve()
    expect(vi.getTimerCount()).toBe(3)
    void w.arrive('b1', 'B')
    expect((await last).kind).toBe('full')
    expect(vi.getTimerCount()).toBe(3)
    expect(removed).toHaveBeenCalledWith('abort', expect.any(Function))
  })
})
