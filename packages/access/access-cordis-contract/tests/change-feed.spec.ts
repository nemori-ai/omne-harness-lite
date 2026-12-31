import { describe, expect, it } from 'vitest'
import { createChangeFeed } from '@omne-harness/access-cordis-contract'

const watcher = () => {
  const seen: string[] = []
  return { seen, changed: () => void seen.push('changed'), closed: () => void seen.push('closed') }
}

describe('who is told that a thing was written', () => {
  it('everybody watching that thing of that tenant, and nobody watching another', () => {
    const feed = createChangeFeed()
    const [one, two, other, elsewhere] = [watcher(), watcher(), watcher(), watcher()]
    feed.subscribe('t1', 's1', one)
    feed.subscribe('t1', 's1', two)
    feed.subscribe('t1', 's2', other)
    feed.subscribe('t2', 's1', elsewhere)
    feed.changed('t1', 's1')
    expect([one.seen, two.seen, other.seen, elsewhere.seen]).toEqual([
      ['changed'],
      ['changed'],
      [],
      [],
    ])
  })

  it('nobody who stopped watching, and a watcher that fails does not keep the others from hearing', () => {
    const feed = createChangeFeed()
    const [gone, stays] = [watcher(), watcher()]
    const failing = {
      changed() {
        throw new Error('a watcher failed')
      },
      closed() {
        throw new Error('a watcher failed')
      },
    }
    const stop = feed.subscribe('t1', 's1', gone)
    feed.subscribe('t1', 's1', failing)
    feed.subscribe('t1', 's1', stays)
    stop()
    stop()
    expect(() => feed.changed('t1', 's1')).not.toThrow()
    expect([gone.seen, stays.seen]).toEqual([[], ['changed']])
    expect(() => feed.close()).not.toThrow()
    expect(stays.seen).toEqual(['changed', 'closed'])
  })

  it('tells every watcher once that it closed, and nothing after', () => {
    const feed = createChangeFeed()
    const [one, other] = [watcher(), watcher()]
    feed.subscribe('t1', 's1', one)
    feed.subscribe('t2', 's9', other)
    feed.close()
    feed.close()
    feed.changed('t1', 's1')
    expect([one.seen, other.seen]).toEqual([['closed'], ['closed']])
  })

  it('tells every watcher of a tenant, whatever it watches, when another process wrote something of the tenant', () => {
    const feed = createChangeFeed()
    const [one, two, other] = [watcher(), watcher(), watcher()]
    feed.subscribe('t1', 's1', one)
    feed.subscribe('t1', 's2', two)
    feed.subscribe('t2', 's1', other)
    feed.changedTenant('t1')
    expect([one.seen, two.seen, other.seen]).toEqual([['changed'], ['changed'], []])
  })
})
