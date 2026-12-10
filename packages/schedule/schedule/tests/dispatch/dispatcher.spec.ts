import { describe, expect, it } from 'vitest'
import { createDispatcher } from '../../src/dispatch/dispatcher.ts'
import { atRest } from '../../src/dispatch/rest.ts'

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
    const commits: { kind: string }[] = []
    const asked: unknown[] = []
    const dispatcher = createDispatcher({
      owner: { kind: 'tenant', tenantId: 't', ownerId: 'o' },
      store: {
        pending: async () => ({ kind: 'unavailable' }),
        commit: async (command: { kind: string }) => {
          if (command.kind !== 'beat') commits.push(command)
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

describe('a scope with nothing to watch and nothing owed', () => {
  const EMPTY = {
    stale: [],
    due: [],
    active: false,
    watch: null,
    earliest: null,
    jobs: [],
    notices: [],
    deliveries: [],
  }

  it.each([
    ['an active schedule, even with no next slot in the window', { active: true }],
    ['a stale schedule', { stale: [{}] }],
    ['a due slot', { due: [{}] }],
    ['an open Job', { jobs: [{}] }],
    ['a notice to hand', { notices: [{}] }],
    ['a delivery to hand', { deliveries: [{}] }],
  ])('is not at rest with %s', (_, part) => {
    expect(atRest({ ...EMPTY, ...part } as never)).toBe(false)
  })

  it('is at rest with no active schedule and nothing owed, whatever the watch record says', () => {
    expect(atRest(EMPTY)).toBe(true)
    expect(atRest({ ...EMPTY, watch: { beatAt: 'a', watchFrom: 'b' } } as never)).toBe(true)
  })

  /** A dispatcher whose timers the test holds, over a store that answers what `pending` says now. */
  function world(job: unknown = null) {
    const timers = new Set<() => void>()
    const hints = new Set<() => void>()
    const commits: { kind: string }[] = []
    const state = {
      pending: EMPTY as unknown,
      commit: 'committed',
      rounds: 0,
      unavailable: false,
      read: undefined as (() => unknown) | undefined,
      owned: true,
    }
    const dispatcher = createDispatcher({
      owner: { kind: 'tenant', tenantId: 't', ownerId: 'o' },
      owns: async () => state.owned,
      store: {
        pending: async () => {
          state.rounds += 1
          if (state.unavailable) return { kind: 'unavailable' }
          const value = state.pending
          await state.read?.()
          return { kind: 'ok', value }
        },
        commit: async (command: { kind: string }) => {
          commits.push(command)
          return { kind: state.commit, replayed: false }
        },
        job: async () => ({ kind: 'ok', value: job }),
      },
      executor: () => undefined,
      time: {
        now: () => 0,
        after: (_ms: number, run: () => void) => {
          timers.add(run)
          return () => void timers.delete(run)
        },
        at: (_at: number, run: () => void) => {
          hints.add(run)
          return () => void hints.delete(run)
        },
      },
      policy: {
        intervalMs: 1000,
        gapMs: 1000,
        roundLimit: 5,
        classifyPages: 1,
        busyWaitMs: 1_800_000,
      },
    } as never)
    const quiesce = async () => {
      for (let turn = 0; turn < 8; turn += 1) await settle()
    }
    return { dispatcher, timers, hints, commits, state, quiesce }
  }

  it('arms no periodic round after a round that found it at rest: nothing reads or commits until it is woken', async () => {
    const w = world()
    w.dispatcher.start()
    await w.quiesce()
    expect(w.state.rounds).toBe(1)
    expect(w.timers.size).toBe(0)
  })

  it('at rest, a look after a commit made elsewhere reads once and starts no round while nothing is owed: no heartbeat, no timer', async () => {
    const w = world()
    w.dispatcher.start()
    await w.quiesce()
    const beats = w.commits.length
    await w.dispatcher.look()
    await w.quiesce()
    expect(w.state.rounds).toBe(2)
    expect(w.commits.length).toBe(beats)
    expect(w.timers.size).toBe(0)
  })

  it.each([
    ['an active schedule', { active: true }],
    ['a store that cannot say', null],
  ])(
    'at rest, a look that finds %s starts a round and its periodic rounds come back',
    async (_, found) => {
      const w = world()
      w.dispatcher.start()
      await w.quiesce()
      const beats = w.commits.length
      if (found === null) w.state.unavailable = true
      else w.state.pending = { ...EMPTY, ...found }
      await w.dispatcher.look()
      await w.quiesce()
      expect(w.commits.length).toBe(beats + 1)
      expect(w.timers.size).toBe(1)
    },
  )

  it('a look reads nothing while the periodic round is armed, and nothing once closed: the next round sees what was committed', async () => {
    const w = world()
    w.state.pending = { ...EMPTY, active: true }
    w.dispatcher.start()
    await w.quiesce()
    await w.dispatcher.look()
    expect(w.state.rounds).toBe(1)
    const rested = world()
    rested.dispatcher.start()
    await rested.quiesce()
    await rested.dispatcher.close()
    await rested.dispatcher.look()
    expect(rested.state.rounds).toBe(1)
  })

  it("a look reads nothing once the work of the scope is another process's", async () => {
    const w = world()
    w.dispatcher.start()
    await w.quiesce()
    w.state.owned = false
    await w.dispatcher.look()
    expect(w.state.rounds).toBe(1)
  })

  it('a look whose read is overtaken by a wake starts no round of its own: the round of the wake sees what was committed', async () => {
    const w = world()
    w.dispatcher.start()
    await w.quiesce()
    w.state.pending = { ...EMPTY, active: true }
    w.state.read = async () => {
      w.state.read = undefined
      w.dispatcher.wake()
      await w.quiesce()
    }
    await w.dispatcher.look()
    await w.quiesce()
    expect(w.commits.filter(command => command.kind === 'beat').length).toBe(2)
    expect(w.timers.size).toBe(1)
  })

  it('a look that falls in a round waits for it, then reads: the round may have read before the commit', async () => {
    const w = world()
    w.state.read = () => {
      w.state.read = undefined
      w.state.pending = { ...EMPTY, active: true }
    }
    w.dispatcher.start()
    await w.dispatcher.look()
    await w.quiesce()
    expect(w.commits.filter(command => command.kind === 'beat').length).toBe(2)
    expect(w.timers.size).toBe(1)
  })

  it('keeps its periodic round while a schedule is active', async () => {
    const w = world()
    w.state.pending = { ...EMPTY, active: true }
    w.dispatcher.start()
    await w.quiesce()
    expect(w.timers.size).toBe(1)
    const [fire] = [...w.timers]
    w.timers.clear()
    fire?.()
    await w.quiesce()
    expect(w.state.rounds).toBe(2)
    expect(w.timers.size).toBe(1)
  })

  it('goes to rest when the last active schedule is gone, and a wake brings the periodic round back', async () => {
    const w = world()
    w.state.pending = { ...EMPTY, active: true, earliest: '2026-01-01T00:00:00.000Z' }
    w.dispatcher.start()
    await w.quiesce()
    expect([w.timers.size, w.hints.size]).toEqual([1, 1])
    w.state.pending = EMPTY
    w.dispatcher.wake()
    await w.quiesce()
    expect([w.timers.size, w.hints.size]).toEqual([0, 0])
    w.dispatcher.wake()
    await w.quiesce()
    expect(w.timers.size).toBe(0)
    w.state.pending = { ...EMPTY, active: true }
    w.dispatcher.wake()
    await w.quiesce()
    expect(w.state.rounds).toBe(4)
    expect(w.timers.size).toBe(1)
  })

  const work = { kind: 'program', programRef: 'p', input: {} } as const

  it.each(['committed', 'unknown', 'stale'])(
    'a direct start whose commit answers %s is followed by a round: the Job may be there',
    async answer => {
      const w = world()
      w.dispatcher.start()
      await w.quiesce()
      w.state.commit = answer
      await w.dispatcher.startDirect(work, 'k')
      await w.quiesce()
      expect(w.state.rounds).toBe(2)
    },
  )

  it('a cancel whose commit keeps answering stale was not written: it says so, and says unknown of no commit', async () => {
    const facts = {
      state: 'accepted',
      stopState: 'none',
      executionRef: null,
      outcome: null,
      reason: null,
    }
    const w = world({ facts, revision: 1 })
    w.state.commit = 'stale'
    expect(await w.dispatcher.cancel('job-1' as never)).toEqual({ kind: 'contended' })
    expect(w.commits.map(command => command.kind)).toEqual(['step', 'step', 'step'])
  })

  it.each(['committed', 'unknown'])(
    'a cancel whose commit answers %s is followed by a round',
    async answer => {
      const facts = {
        state: 'accepted',
        stopState: 'none',
        executionRef: null,
        outcome: null,
        reason: null,
      }
      const w = world({ facts, revision: 1 })
      w.dispatcher.start()
      await w.quiesce()
      w.state.commit = answer
      await w.dispatcher.cancel('job-1' as never)
      await w.quiesce()
      expect(w.commits.map(command => command.kind)).toEqual(['beat', 'step', 'beat'])
      expect(w.state.rounds).toBe(2)
    },
  )
})
