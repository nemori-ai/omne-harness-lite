// How far the views of a tenant have read: checked against the model of a tenant's writes and reads, with random orders.
import type { CommitPosition } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { TenantViews, type TenantView } from '../../../src/rows/work-unit/tenant-views.ts'

const T = 'tenant-a'

type Subject = Pick<TenantViews, 'add' | 'caughtUp' | 'lost'>
type Commit = Readonly<{ generation: number; seq: number; mine: boolean }>

/** A seeded generator: the same seed gives the same order of operations. */
function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state)
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296
  }
}

const turn = (): Promise<void> => new Promise(done => setImmediate(done))

/** One storage, one process under test and the other connections, as the model has them: what committed, what the views of
 *  this process hold, and the notices on their way. A reread reads what is committed when it begins, and lands later. */
function world(make: (now: () => CommitPosition) => Subject, random: () => number) {
  const commits: Commit[] = []
  const seen = new Set<number>()
  const mail: CommitPosition[] = []
  const landing: Array<(read: boolean) => void> = []
  const broken: string[] = []
  let generation = 1
  let inGeneration = 0
  const now = (): CommitPosition => ({ generation, seq: inGeneration })
  const subject = make(now)
  const reread = (): Promise<void> => {
    const upTo = commits.length
    return new Promise((done, failed) => {
      landing.push(read => {
        if (!read) return failed(new Error('the view could not read'))
        for (let id = 0; id < upTo; id += 1) seen.add(id)
        for (const id of seen) if (id >= upTo && commits[id]?.mine !== true) seen.delete(id)
        done()
      })
    })
  }
  const view: TenantView = { tenant: reread, all: reread }
  subject.add(view)
  const commit = (mine: boolean): void => {
    inGeneration += 1
    commits.push({ generation, seq: inGeneration, mine })
    if (mine) seen.add(commits.length - 1)
    else if (random() < 0.8) mail.push(now())
  }
  const holds = (needed: CommitPosition, what: string): void => {
    commits.forEach((made, id) => {
      if (made.generation !== needed.generation || made.seq > needed.seq || seen.has(id)) return
      broken.push(`${what} up to ${String(needed.seq)} without commit ${String(made.seq)}`)
    })
  }
  const asked = (needed: CommitPosition, reached: CommitPosition, what: string): void => {
    void subject.caughtUp(T, needed, reached).then(read => {
      if (read) holds(needed, what)
    })
  }
  const others = (): number =>
    commits.findLast(made => made.generation === generation && !made.mine)?.seq ?? 0
  const pick = <V>(from: V[]): V | undefined =>
    from.splice(Math.floor(random() * from.length), 1)[0]
  const steps: Array<() => void> = [
    () => commit(false),
    () => commit(false),
    () => commit(true),
    () => asked({ generation, seq: others() }, now(), 'answered'),
    () => asked({ generation, seq: others() }, now(), 'answered'),
    () => {
      const at = pick(mail)
      if (at !== undefined) asked(at, at, 'noted')
    },
    () => void pick(mail),
    () => pick(landing)?.(random() < 0.9),
    () => pick(landing)?.(true),
    () => {
      generation += 1 + Math.floor(random() * 3)
      inGeneration = 0
    },
    () => {
      if (random() < 0.5) mail.length = 0
      void subject.lost()
    },
  ]
  return {
    broken,
    async run(length: number): Promise<void> {
      for (let at = 0; at < length; at += 1) {
        steps[Math.floor(random() * steps.length)]?.()
        await turn()
      }
      while (landing.length > 0) {
        landing.shift()?.(true)
        await turn()
      }
    },
  }
}

async function brokenOver(
  make: (now: () => CommitPosition) => Subject,
  seeds: number,
): Promise<string[]> {
  const broken: string[] = []
  for (let seed = 1; seed <= seeds; seed += 1) {
    const w = world(make, seeded(seed))
    await w.run(80)
    broken.push(...w.broken.map(line => `seed ${String(seed)}: ${line}`))
  }
  return broken
}

describe('how far the views of a tenant have read, under any order of commits, notices, rereads and restarts', () => {
  it('never says the views read up to a commit they do not hold', async () => {
    expect(await brokenOver(() => new TenantViews(), 400)).toEqual([])
  })

  it('is told apart from views that are never brought up', async () => {
    const never: Subject = {
      add: () => () => undefined,
      caughtUp: () => Promise.resolve(true),
      lost: () => Promise.resolve(),
    }
    expect(await brokenOver(() => never, 40)).not.toEqual([])
  })

  it('is told apart from views that take the positions of two generations of the storage for the same', async () => {
    const make = (): Subject => {
      const views = new TenantViews()
      const flat = (at: CommitPosition): CommitPosition => ({ generation: 0, seq: at.seq })
      return {
        add: view => views.add(view),
        caughtUp: (tenant, needed, reached) => views.caughtUp(tenant, flat(needed), flat(reached)),
        lost: () => views.lost(),
      }
    }
    expect(await brokenOver(make, 200)).not.toEqual([])
  })

  it('is told apart from views that note where the storage is when a reread ends, not where it was known to be before', async () => {
    const make = (now: () => CommitPosition): Subject => {
      const views = new TenantViews()
      const late = (): CommitPosition => {
        let at: CommitPosition | undefined
        const read = (): CommitPosition => (at ??= now())
        return {
          get generation() {
            return read().generation
          },
          get seq() {
            return read().seq
          },
        }
      }
      return {
        add: view => views.add(view),
        caughtUp: (tenant, needed) => views.caughtUp(tenant, needed, late()),
        lost: () => views.lost(),
      }
    }
    expect(await brokenOver(make, 200)).not.toEqual([])
  })
})

describe('the rereads of one tenant', () => {
  const at = (seq: number, generation = 1): CommitPosition => ({ generation, seq })

  function counted() {
    const views = new TenantViews()
    const order: string[] = []
    const ends: Array<() => void> = []
    views.add({
      tenant: tenant =>
        new Promise<void>(done => {
          order.push(`begin ${tenant}`)
          ends.push(() => {
            order.push(`end ${tenant}`)
            done()
          })
        }),
      all: async () => void order.push('all'),
    })
    return { views, order, ends }
  }

  it('run one after another, and a reread asked for while one runs is spared when that one read far enough', async () => {
    const { views, order, ends } = counted()
    const first = views.caughtUp(T, at(2), at(5))
    const second = views.caughtUp(T, at(4), at(6))
    const third = views.caughtUp(T, at(6), at(6))
    await turn()
    expect(order).toEqual([`begin ${T}`])
    ends.shift()?.()
    await turn()
    expect(order).toEqual([`begin ${T}`, `end ${T}`, `begin ${T}`])
    ends.shift()?.()
    expect([await first, await second, await third]).toEqual([true, true, true])
    expect(order).toHaveLength(4)
  })

  it('read nothing again while the views have read as far as is asked, on the same generation of the storage', async () => {
    const { views, order, ends } = counted()
    const read = views.caughtUp(T, at(0), at(3))
    await turn()
    ends.shift()?.()
    await read
    for (const needed of [0, 1, 3]) expect(await views.caughtUp(T, at(needed), at(9))).toBe(true)
    expect(order).toHaveLength(2)
    void views.caughtUp(T, at(0, 2), at(0, 2))
    await turn()
    expect(order).toHaveLength(3)
  })

  it('are not waited for by one that asks for no more than the views already read', async () => {
    const { views, order, ends } = counted()
    const first = views.caughtUp(T, at(0), at(3))
    await turn()
    ends.shift()?.()
    await first
    const running = views.caughtUp(T, at(5), at(5))
    await turn()
    let answered = false
    void views.caughtUp(T, at(2), at(9)).then(read => (answered = read))
    await Promise.resolve()
    expect([answered, order]).toEqual([true, [`begin ${T}`, `end ${T}`, `begin ${T}`]])
    ends.shift()?.()
    expect(await running).toBe(true)
  })

  it('wait for the reread of everything that began before them', async () => {
    const views = new TenantViews()
    const order: string[] = []
    let ended: () => void = () => {}
    views.add({
      tenant: async tenant => void order.push(`read ${tenant}`),
      all: () =>
        new Promise<void>(done => {
          order.push('begin all')
          ended = () => {
            order.push('end all')
            done()
          }
        }),
    })
    void views.lost()
    await turn()
    const read = views.caughtUp(T, at(1), at(1))
    await turn()
    expect(order).toEqual(['begin all'])
    ended()
    expect(await read).toBe(true)
    expect(order).toEqual(['begin all', 'end all', `read ${T}`])
  })

  it('note nothing when a view could not read: the next that asks reads again', async () => {
    const views = new TenantViews()
    let reads = 0
    views.add({
      tenant: async () => {
        reads += 1
        if (reads === 1) throw new Error('the view could not read')
      },
      all: async () => undefined,
    })
    views.add({ tenant: async () => undefined, all: async () => undefined })
    expect(await views.caughtUp(T, at(1), at(1))).toBe(false)
    expect(await views.caughtUp(T, at(1), at(1))).toBe(true)
    expect(await views.caughtUp(T, at(1), at(1))).toBe(true)
    expect(reads).toBe(2)
  })

  it('forget what was read when notices were missed: everything is reread after the reread that runs, and the next that asks reads again', async () => {
    const { views, order, ends } = counted()
    const first = views.caughtUp(T, at(1), at(1))
    await turn()
    const everything = views.lost()
    await turn()
    expect(order).toEqual([`begin ${T}`])
    ends.shift()?.()
    await Promise.all([first, everything])
    expect(order).toEqual([`begin ${T}`, `end ${T}`, 'all'])
    await views.lost()
    const again = views.caughtUp(T, at(1), at(1))
    await turn()
    expect(order).toEqual([`begin ${T}`, `end ${T}`, 'all', 'all', `begin ${T}`])
    ends.shift()?.()
    expect(await again).toBe(true)
  })
})
