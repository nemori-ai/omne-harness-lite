import { describe, expect, it } from 'vitest'
import { createDispatcher } from '../../src/dispatch/dispatcher.ts'

const settle = () => new Promise(resolve => setTimeout(resolve, 0))

/** A dispatcher over a store with nothing pending, whose reads the test lets through one at a time. */
function world(owns?: () => Promise<boolean>) {
  const gates: (() => void)[] = []
  const commits: string[] = []
  let rounds = 0
  const dispatcher = createDispatcher({
    ...(owns === undefined ? {} : { owns }),
    owner: { kind: 'tenant', tenantId: 't', ownerId: 'o' },
    store: {
      async pending() {
        rounds += 1
        await new Promise<void>(resolve => gates.push(resolve))
        const value = {
          stale: [],
          due: [],
          active: false,
          watch: null,
          earliest: null,
          jobs: [],
          notices: [],
          deliveries: [],
        }
        return { kind: 'ok', value }
      },
      commit: async (command: { kind: string }) => {
        commits.push(command.kind)
        return { kind: 'committed' }
      },
      job: async () => ({ kind: 'ok', value: null }),
    },
    time: { now: () => 0, after: () => () => {}, at: () => () => {} },
    policy: {
      intervalMs: 1000,
      gapMs: 1000,
      roundLimit: 5,
      classifyPages: 1,
      busyWaitMs: 1_800_000,
    },
  } as never)
  const release = async () => {
    gates.shift()?.()
    await settle()
  }
  return { dispatcher, release, rounds: () => rounds, commits }
}

describe('a scope another process dispatches', () => {
  it("is left alone here: a round asked, woken or started writes no heartbeat and reads nothing, until the scope is this process's", async () => {
    let mine = false
    const w = world(async () => mine)
    expect(await w.dispatcher.round()).toEqual({ kind: 'done', refreshed: 0, disposed: 0 })
    w.dispatcher.wake()
    w.dispatcher.start()
    await settle()
    expect([w.rounds(), w.commits]).toEqual([0, []])

    mine = true
    const round = w.dispatcher.round()
    await settle()
    expect([w.rounds(), w.commits]).toEqual([1, ['beat']])
    await w.release()
    expect(await round).toEqual({ kind: 'done', refreshed: 0, disposed: 0 })
  })
})

describe('waking the dispatcher', () => {
  it('starts a round when none is in flight', async () => {
    const w = world()
    w.dispatcher.wake()
    await settle()
    expect(w.rounds()).toBe(1)
    await w.release()
    expect(w.rounds()).toBe(1)
  })

  it('during a round it asks for one more after it, however often it is woken', async () => {
    const w = world()
    const first = w.dispatcher.round()
    await settle()
    w.dispatcher.wake()
    w.dispatcher.wake()
    await settle()
    expect(w.rounds()).toBe(1)
    await w.release()
    await first
    await settle()
    expect(w.rounds()).toBe(2)
    await w.release()
    expect(w.rounds()).toBe(2)
  })

  it('reports a woken round that fails: nobody awaits a wake', async () => {
    const reported: unknown[] = []
    const down = new Error('the store is down')
    const dispatcher = createDispatcher({
      owner: { kind: 'tenant', tenantId: 't', ownerId: 'o' },
      store: {
        pending: async () => {
          throw down
        },
        commit: async () => ({ kind: 'committed' }),
        job: async () => ({ kind: 'ok', value: null }),
      },
      time: { now: () => 0, after: () => () => {}, at: () => () => {} },
      policy: {
        intervalMs: 1000,
        gapMs: 1000,
        roundLimit: 5,
        classifyPages: 1,
        busyWaitMs: 1_800_000,
      },
      report: (error: unknown) => void reported.push(error),
    } as never)
    dispatcher.wake()
    await settle()
    await settle()
    expect(reported).toEqual([down])
  })

  it('does nothing once the dispatcher is closed', async () => {
    const w = world()
    await w.dispatcher.close()
    w.dispatcher.wake()
    await settle()
    expect(w.rounds()).toBe(0)
  })

  it('a round asked of a closed dispatcher writes no heartbeat and reads nothing', async () => {
    const w = world()
    await w.dispatcher.close()
    expect(await w.dispatcher.round()).toEqual({ kind: 'done', refreshed: 0, disposed: 0 })
    expect([w.rounds(), w.commits]).toEqual([0, []])
  })
})

describe('starting a Job directly', () => {
  const work = { kind: 'program', programRef: 'p', input: {} } as const
  function direct(accepts?: () => Promise<unknown>) {
    const commits: unknown[] = []
    const asked: unknown[] = []
    const dispatcher = createDispatcher({
      owner: { kind: 'tenant', tenantId: 't', ownerId: 'o' },
      store: {
        pending: async () => ({ kind: 'unavailable' }),
        commit: async (command: unknown) => {
          commits.push(command)
          return { kind: 'committed', replayed: false }
        },
        job: async () => ({ kind: 'ok', value: null }),
      },
      executor: (given: unknown) => {
        asked.push(given)
        return accepts === undefined ? undefined : { accepts }
      },
      time: { now: () => 0, after: () => () => {}, at: () => () => {} },
      policy: {
        intervalMs: 1000,
        gapMs: 1000,
        roundLimit: 5,
        classifyPages: 1,
        busyWaitMs: 1_800_000,
      },
    } as never)
    return { dispatcher, commits, asked }
  }

  it('asks the executor of the path whether the work stands, and accepts the Job it takes', async () => {
    const w = direct(async () => ({ kind: 'accepted' }))
    expect(await w.dispatcher.startDirect(work, 'k', 'human')).toMatchObject({ kind: 'started' })
    expect(w.asked).toEqual([work])
    expect(w.commits).toHaveLength(1)
  })

  it('refuses work the executor refuses, with its reason, and accepts no Job', async () => {
    const w = direct(async () => ({ kind: 'refused', reason: 'A1.evidence: 要有证据' }))
    const answer = await w.dispatcher.startDirect(work, 'k', 'agent')
    expect(answer).toMatchObject({ kind: 'refused', reason: 'A1.evidence: 要有证据' })
    expect(w.commits).toEqual([])
  })

  it.each([
    ['does not know', async () => ({ kind: 'unknown', reason: 'x' })],
    [
      'throws',
      async () => {
        throw new Error('lost')
      },
    ],
  ])('answers unknown and accepts no Job when the executor %s', async (_, accepts) => {
    const w = direct(accepts)
    expect(await w.dispatcher.startDirect(work, 'k')).toMatchObject({ kind: 'unknown' })
    expect(w.commits).toEqual([])
  })

  it('accepts the Job when no executor is registered: it is blocked where carriers are checked', async () => {
    const w = direct()
    expect(await w.dispatcher.startDirect(work, 'k')).toMatchObject({ kind: 'started' })
    expect(w.commits).toHaveLength(1)
  })
})
