import { OFFICIAL_LOOP } from '@omne-harness/agent'
import type {
  ExecutionRevision,
  Failure,
  LoopRecordEntry,
  LoopStandingObservation,
  LoopStood,
} from '@omne-harness/agent-contract'
import type { SessionLoopAt, SessionLoopListener } from '@omne-harness/agent-access'
import { fail, succeed } from '@omne-harness/operation-result'
import { describe, expect, it } from 'vitest'
import { createSessionLoops, type LoopsPorts } from '../../../src/rows/agent-access/loops.ts'
import {
  finalStandingBody,
  jsonOf,
  standingKept,
  standingBody,
  standingFrame,
} from '../../../src/rows/agent-access/loop-shapes.ts'

const loose = (value: unknown) => value as never
const settle = () => new Promise(resolve => setTimeout(resolve, 0))
const AT: SessionLoopAt = loose({ principal: { who: 'login' }, tenant: 'tenant-a', session: 's-1' })
const ACCESS = { principal: AT.principal, tenant: AT.tenant }
const INSTANCE = 'instance-1'
const GONE: Failure = { kind: 'unavailable', owner: 'somewhere', diagnostic: 'away' }
const DEFINITION = { owner: 'o', name: 'coding', revision: '1', digest: 'd' }
const OFFICIAL_PIN = { kind: 'named', name: OFFICIAL_LOOP.name, version: OFFICIAL_LOOP.version }
const FINAL = {
  exits: [{ node: 'take', exit: 'taken', to: 'model', times: 2 }],
  shares: [{ node: 'fan', returned: 1, raised: 0, withdrawn: 1 }],
  stopped: [{ node: 'model', times: 1 }],
}

const stood = (revision: string, node = 'model'): LoopStood => ({
  revision: revision as ExecutionRevision,
  root: { node, call: 2, walked: [], shares: null },
  detached: [],
  exits: [{ node: 'take', exit: 'taken', to: 'model', times: 1 }],
})
const adopted = (attendance = 'attended'): LoopRecordEntry[] =>
  loose([
    {
      kind: 'adopted',
      adoption: {
        name: OFFICIAL_LOOP.name,
        version: OFFICIAL_LOOP.version,
        attendance,
        closing: 'custody',
      },
    },
  ])
const active = (execution = 'exec-1') => ({ kind: 'active', execution: { execution } })
const ended = (run: string, execution: string) => ({
  run,
  execution: { execution },
  terminal: { run, outcome: 'completed' },
})

// The ports of the row over doubles: what each answers is in `state`, what each was asked in `asked`.
function world() {
  const asked: unknown[] = []
  const shown: { now: LoopStandingObservation } = { now: { kind: 'absent' } }
  const signals: AbortSignal[] = []
  const commits = new Set<(kinds: readonly string[]) => void>()
  let wake: (() => void) | null = null
  const state = {
    work: succeed({
      run: active(),
      definition: { adopted: DEFINITION },
      creation: {},
      changes: [],
      executions: [],
    }) as unknown,
    record: succeed({ entries: adopted(), lastAttachment: { instance: INSTANCE } }) as unknown,
    route: 'live' as 'live' | 'mute' | 'no-live-route' | 'failure',
    kept: FINAL as unknown,
    deaf: false,
  }
  const handle = {
    instance: INSTANCE,
    observe: async function* () {},
    standing: (input: { execution: string; signal: AbortSignal }) => {
      signals.push(input.signal)
      asked.push({ standing: input.execution })
      // As the slot of a runtime shows it: what there is now at once, then each change.
      return (async function* (): AsyncGenerator<LoopStandingObservation> {
        let last: LoopStandingObservation | null = null
        while (state.deaf || !input.signal.aborted) {
          if (shown.now !== last) {
            last = shown.now
            yield last
          } else
            await new Promise<void>(resolve => {
              wake = resolve
              input.signal.addEventListener('abort', () => resolve(), { once: true })
            })
        }
      })()
    },
  }
  const ports: LoopsPorts = loose({
    readWork: (access: unknown) => {
      asked.push({ readWork: access })
      return state.work === undefined ? undefined : Promise.resolve(state.work)
    },
    loops: {
      journal: {
        loadLoop: async ({ execution }: { execution: string }) => {
          asked.push({ loadLoop: execution })
          return state.record
        },
      },
      graphs: {
        read: async ({ digest, execution }: { digest: string; execution?: string }) => {
          asked.push({ graph: digest, execution })
          return fail(GONE)
        },
      },
      definitions: {
        resolve: async ({ name }: { name: string }) => {
          asked.push({ resolve: name })
          return succeed({ ...OFFICIAL_LOOP, name, version: '7' })
        },
      },
    },
    adoptions: { resolve: async () => succeed({ definition: { references: [] } }) },
    instances: {
      connect: async (input: unknown) => {
        asked.push({ connect: input })
        if (state.route === 'failure') return fail(GONE)
        if (state.route === 'no-live-route') return succeed({ kind: state.route })
        const { standing: _standing, ...mute } = handle
        return succeed({ kind: 'live', handle: state.route === 'live' ? handle : mute })
      },
    },
    ended: async (_at: unknown, run: string) => {
      asked.push({ ended: run })
      return state.kept
    },
    commits: (tenant: unknown, session: unknown, onCommit: (kinds: readonly string[]) => void) => {
      asked.push({ commits: [tenant, session] })
      commits.add(onCommit)
      return () => commits.delete(onCommit)
    },
  })
  return {
    state,
    asked,
    signals,
    loops: createSessionLoops(ports),
    shows(item: LoopStandingObservation) {
      shown.now = item
      wake?.()
    },
    async commit(...kinds: string[]) {
      for (const onCommit of commits) onCommit(kinds)
      await settle()
    },
    listening: () => commits.size,
    count: (key: string) => asked.filter(item => key in (item as object)).length,
  }
}

type World = ReturnType<typeof world>
const loopOf = (read: unknown) => (read as { loop: Record<string, unknown> }).loop

describe('the standing and the pin in the shape of the protocol', () => {
  it('lays the tree of regions flat: each region under the path of share indexes that leads to it, a share by how it stands', () => {
    const inner = { node: 'work', call: 4, walked: [], shares: null }
    const root = {
      node: 'fan',
      call: null,
      walked: [
        { node: 'model', exit: 'reply', route: 0, times: 2, max: 8 },
        { node: 'take', exit: 'taken', route: 1, times: 1, max: null },
      ],
      shares: [
        'unopened',
        { ...inner, withdrawn: false },
        'returned',
        { ...inner, node: 'deep', shares: ['raised', { ...inner, withdrawn: true }] },
        'withdrawn',
      ],
    }
    const detached = [{ node: 'build', call: 2, reference: 'ref-1' }]
    const exits = [{ node: 'fan/work', exit: 'result', to: 'good', times: 3 }]
    expect(standingBody(loose({ root, detached, exits }))).toEqual({
      regions: [
        {
          path: [],
          node: 'fan',
          walked: [
            { node: 'model', exit: 'reply', route: 0, times: 2, max: 8 },
            { node: 'take', exit: 'taken', route: 1, times: 1 },
          ],
          shares: ['unopened', 'open', 'returned', 'open', 'withdrawn'],
        },
        { path: [1], node: 'work', call: 4, walked: [] },
        { path: [3], node: 'deep', call: 4, walked: [], shares: ['raised', 'withdrawing'] },
        { path: [3, 1], node: 'work', call: 4, walked: [] },
      ],
      detached,
      exits,
    })
  })

  it('frames a standing under its execution and revision; a revision that is not a whole number frames nothing', () => {
    expect(standingFrame('exec-1', stood('12'))).toEqual({
      kind: 'standing',
      execution: 'exec-1',
      revision: '12',
      standing: {
        regions: [{ path: [], node: 'model', call: 2, walked: [] }],
        detached: [],
        exits: [{ node: 'take', exit: 'taken', to: 'model', times: 1 }],
      },
    })
    for (const revision of ['r12', '012', '', '1.5', '-1'])
      expect([revision, standingFrame('exec-1', stood(revision))]).toEqual([revision, null])
    expect(standingFrame('exec-1', stood('0'))).not.toBeNull()
  })

  it('reads the standing an execution ended on as Session kept it, and nothing that is not that shape', () => {
    expect(finalStandingBody(FINAL)).toEqual(FINAL)
    const noisy = { ...FINAL, exits: [{ ...FINAL.exits[0], note: 'x' }], more: 1 }
    expect(finalStandingBody(noisy)).toEqual(FINAL)
    expect(finalStandingBody({ exits: [], shares: [], stopped: [] })).toEqual({
      exits: [],
      shares: [],
      stopped: [],
    })
    for (const bad of [
      null,
      'standing',
      { ...FINAL, exits: undefined },
      { ...FINAL, shares: {} },
      { ...FINAL, stopped: [null] },
      { ...FINAL, exits: [{ node: 'take', exit: 'taken', to: 'model', times: -1 }] },
      { ...FINAL, exits: [{ node: 'take', exit: 'taken', times: 2 }] },
      { ...FINAL, exits: [{ node: 'take', exit: 'taken', to: '', times: 2 }] },
      { ...FINAL, exits: [{ node: 'take', exit: '', to: 'model', times: 1 }] },
      { ...FINAL, exits: [{ node: 3, exit: 'taken', to: 'model', times: 1 }] },
      { ...FINAL, shares: [{ node: 'fan', returned: 1, raised: 0.5, withdrawn: 1 }] },
      { ...FINAL, shares: [{ node: 'fan', returned: 1, raised: 0 }] },
      { ...FINAL, shares: 'none' },
      { ...FINAL, stopped: ['model'] },
      { ...FINAL, stopped: [{ node: '', times: 1 }] },
      { ...FINAL, stopped: [{ node: 'model', times: '1' }] },
    ])
      expect([bad, finalStandingBody(bad)]).toEqual([bad, null])
  })
})

describe('the standing a run ended on, off the history of its session', () => {
  const page = (...entries: readonly (readonly [string, unknown])[]) =>
    entries.map(([kind, payload]) => ({ kind, payload: jsonOf(payload) }))

  it('is on the terminal entry of the run, or noted on the history for the run; an entry of another run or kind holds none', () => {
    const terminal = { terminal: { run: 'run-1' }, end: { standing: FINAL } }
    expect(standingKept(page(['run.terminal', terminal]), 'run-1')).toEqual(FINAL)
    expect(standingKept(page(['run.terminal', terminal]), 'run-2')).toBeNull()
    expect(standingKept(page(['run.terminal', { terminal: { run: 'run-1' } }]), 'run-1')).toBeNull()
    const noted = { run: 'run-1', terminal: { run: 'run-9' }, standing: FINAL }
    expect(standingKept(page(['history.annotated', noted]), 'run-1')).toEqual(FINAL)
    expect(standingKept(page(['history.annotated', noted]), 'run-9')).toBeNull()
    expect(standingKept(page(['message.delivered', noted]), 'run-1')).toBeNull()
    expect(standingKept(page(['run.terminal', null]), 'run-1')).toBeNull()
  })

  it('is the first one the page holds for the run, read from its newest entry back', () => {
    const older = { run: 'run-1', standing: { ...FINAL, stopped: [] } }
    const newer = { terminal: { run: 'run-1' }, end: { standing: FINAL } }
    const other = { terminal: { run: 'run-2' }, end: { standing: { exits: [] } } }
    const entries = page(
      ['run.terminal', other],
      ['run.terminal', newer],
      ['history.annotated', older],
    )
    expect(standingKept(entries, 'run-1')).toEqual(FINAL)
    expect(standingKept([], 'run-1')).toBeNull()
  })
})

describe('reading the loop of a session (C401, C402)', () => {
  it.each([
    [{ kind: 'denied', action: 'readWork' }, 'absent'],
    [{ kind: 'invalid', field: 'session', reason: 'unknown' }, 'absent'],
    [GONE, 'unavailable'],
    [{ kind: 'quarantined', diagnostic: 'x' }, 'unavailable'],
  ] as const)('a session whose work reads %j is %s', async (failure, kind) => {
    const w = world()
    w.state.work = fail(failure)
    expect(await w.loops.read(AT)).toEqual({ kind })
    expect(w.asked).toEqual([{ readWork: { ...ACCESS, session: 's-1' } }])
  })

  it('is unavailable while Session is away', async () => {
    const w = world()
    w.state.work = undefined
    expect(await w.loops.read(AT)).toEqual({ kind: 'unavailable' })
  })

  it('an execution driven: the loop it pinned, where the instance its record names shows it stands, and the revision', async () => {
    const w = world()
    w.shows({ kind: 'standing', value: stood('12') })
    const read = await w.loops.read(AT)
    expect(read).toMatchObject({
      kind: 'read',
      loop: {
        kind: 'driven',
        execution: 'exec-1',
        loop: { pin: OFFICIAL_PIN, attendance: 'attended' },
        revision: '12',
        standing: {
          regions: [{ path: [], node: 'model', call: 2, walked: [] }],
          detached: [],
          exits: [{ node: 'take', exit: 'taken', to: 'model', times: 1 }],
        },
      },
    })
    expect(w.asked.slice(1)).toEqual([
      { loadLoop: 'exec-1' },
      { connect: { ...ACCESS, instance: INSTANCE } },
      { standing: 'exec-1' },
    ])
    expect(w.signals.map(signal => signal.aborted)).toEqual([true])
  })

  it.each([
    [
      'its instance has no live route',
      (w: World): void => {
        w.state.route = 'no-live-route'
      },
    ],
    [
      'its instance cannot be connected to',
      (w: World): void => {
        w.state.route = 'failure'
      },
    ],
    ['its instance shows no standing', (_w: World): void => undefined],
    [
      'its instance is one that shows the standing of no loop',
      (w: World): void => {
        w.state.route = 'mute'
      },
    ],
    [
      'the standing is at a revision that is not a whole number',
      (w: World): void => w.shows({ kind: 'standing', value: stood('r1') }),
    ],
    [
      'the instance ended what it shows',
      (w: World): void => w.shows({ kind: 'ended', reason: 'retired' }),
    ],
  ] as const)('an execution open while %s: the loop it pinned alone', async (_case, arrange) => {
    const w = world()
    w.state.record = succeed({
      entries: adopted('unattended'),
      lastAttachment: { instance: INSTANCE },
    })
    arrange(w)
    const read = await w.loops.read(AT)
    expect(read).toMatchObject({
      kind: 'read',
      loop: {
        kind: 'undriven',
        execution: 'exec-1',
        loop: { pin: OFFICIAL_PIN, attendance: 'unattended' },
      },
    })
    expect(Object.keys(loopOf(read)).sort()).toEqual(['execution', 'kind', 'loop'])
  })

  it('is unavailable when the record of the open execution cannot be read', async () => {
    const w = world()
    w.state.record = fail(GONE)
    expect(await w.loops.read(AT)).toEqual({ kind: 'unavailable' })
    expect(w.count('connect')).toBe(0)
  })

  it('no execution open and none ended: the loop the next one would adopt, by what the session chose', async () => {
    const w = world()
    const idle = { run: { kind: 'none' }, definition: { adopted: DEFINITION }, creation: {} }
    w.state.work = succeed({ ...idle, changes: [], executions: [] })
    expect(await w.loops.read(AT)).toMatchObject({
      kind: 'read',
      loop: { kind: 'idle', next: { pin: OFFICIAL_PIN } },
    })
    expect('last' in loopOf(await w.loops.read(AT))).toBe(false)
    w.state.work = succeed({ ...idle, changes: [{ kind: 'loop', name: 'mine' }] })
    expect(await w.loops.read(AT)).toMatchObject({
      loop: { kind: 'idle', next: { pin: { kind: 'named', name: 'mine', version: '7' } } },
    })
    w.state.work = succeed({ ...idle, creation: { initialLoop: { digest: 'sha256:x' } } })
    expect(await w.loops.read(AT)).toEqual({ kind: 'unavailable' })
    expect(w.asked).toContainEqual({ graph: 'sha256:x', execution: undefined })
  })

  it('none open, a graph handed in: the graph is asked for with an execution of the session, which says where it is kept', async () => {
    const w = world()
    w.state.work = succeed({
      run: { kind: 'terminal', terminal: { run: 'run-2' } },
      definition: { adopted: DEFINITION },
      creation: { initialLoop: { digest: 'sha256:x' } },
      changes: [],
      executions: [ended('run-1', 'exec-0'), ended('run-2', 'exec-1')],
    })
    expect(await w.loops.read(AT)).toEqual({ kind: 'unavailable' })
    expect(w.asked).toContainEqual({ graph: 'sha256:x', execution: 'exec-0' })
  })

  it('none open, one ended: with the standing the last one ended on, read off the history; its settled record is not asked', async () => {
    const w = world()
    w.state.work = succeed({
      run: { kind: 'terminal', terminal: { run: 'run-2' } },
      definition: { adopted: DEFINITION },
      creation: {},
      changes: [],
      executions: [
        ended('run-1', 'exec-0'),
        ended('run-2', 'exec-1'),
        { run: 'run-3', terminal: null },
      ],
    })
    const read = await w.loops.read(AT)
    expect(read).toMatchObject({ loop: { kind: 'idle', next: { pin: OFFICIAL_PIN } } })
    expect(loopOf(read).last).toEqual({ execution: 'exec-1', standing: FINAL })
    expect(w.asked).toContainEqual({ ended: 'run-2' })
    expect(w.count('loadLoop')).toBe(0)
    for (const kept of [null, { exits: 'none' }]) {
      w.state.kept = kept
      expect('last' in loopOf(await w.loops.read(AT))).toBe(false)
    }
  })
})

describe('watching the loop of a session (C401, AG-56)', () => {
  function listener() {
    const heard: unknown[] = []
    const on: SessionLoopListener = {
      changed: () => heard.push('changed'),
      stands: frame => heard.push([frame.execution, frame.revision]),
      closed: () => heard.push('closed'),
    }
    return { heard, on }
  }
  async function watching(w: World) {
    const l = listener()
    const stop = await w.loops.watch(AT, l.on)
    if (typeof stop === 'string') throw new Error(stop)
    await settle()
    return { ...l, stop }
  }

  it.each([
    [{ kind: 'denied', action: 'readWork' }, 'absent'],
    [GONE, 'unavailable'],
  ] as const)('a session whose work reads %j is not watched: %s', async (failure, answer) => {
    const w = world()
    w.state.work = fail(failure)
    expect(await w.loops.watch(AT, listener().on)).toBe(answer)
    expect(w.listening()).toBe(0)
  })

  it('shows each standing the instance of the open execution shows, with no read in between', async () => {
    const w = world()
    const l = await watching(w)
    expect(w.asked).toContainEqual({ commits: ['tenant-a', 's-1'] })
    const reads = w.count('readWork')
    w.shows({ kind: 'standing', value: stood('3') })
    await settle()
    w.shows({ kind: 'standing', value: stood('5', 'take') })
    await settle()
    expect(l.heard).toEqual([
      ['exec-1', '3'],
      ['exec-1', '5'],
    ])
    expect([w.count('readWork'), w.count('loadLoop'), w.count('connect')]).toEqual([reads, 1, 1])
  })

  it('says the basis changed when a commit starts, ends or re-attempts a run, annotates one or adopts a declaration; any other commit is nothing while a standing is followed', async () => {
    const w = world()
    const l = await watching(w)
    w.shows({ kind: 'standing', value: stood('3') })
    await settle()
    const reads = w.count('readWork')
    await w.commit('message.delivered', 'entries.interpreted')
    expect([l.heard.length, w.count('readWork')]).toEqual([1, reads])
    for (const kind of [
      'run.started',
      'run.attempt-started',
      'run.attempt-exited',
      'run.attempt-released',
      'run.terminal',
      'history.annotated',
      'session.declaration-adopted',
    ])
      await w.commit('message.delivered', kind)
    expect(l.heard.slice(1)).toEqual(Array.from({ length: 7 }, () => 'changed'))
    expect(w.count('connect')).toBe(1)
  })

  it('lets go of an instance that stops showing the standing, says the basis changed, and looks for the instance again at the next commit', async () => {
    const w = world()
    const l = await watching(w)
    w.shows({ kind: 'standing', value: stood('3') })
    await settle()
    w.shows({ kind: 'absent' })
    await settle()
    expect(l.heard).toEqual([['exec-1', '3'], 'changed'])
    expect(w.signals.map(signal => signal.aborted)).toEqual([true])
    await w.commit('message.delivered')
    expect([w.count('loadLoop'), w.count('connect')]).toEqual([2, 2])
    w.shows({ kind: 'standing', value: stood('9') })
    await settle()
    expect(l.heard.at(-1)).toEqual(['exec-1', '9'])
  })

  it('waits on an instance that shows no standing yet: the first one comes with no commit', async () => {
    const w = world()
    const l = await watching(w)
    expect(l.heard).toEqual([])
    await w.commit('message.delivered')
    expect(w.count('connect')).toBe(1)
    w.shows({ kind: 'standing', value: stood('1') })
    await settle()
    expect(l.heard).toEqual([['exec-1', '1']])
  })

  it.each(['no-live-route', 'failure', 'mute'] as const)(
    'with %s it follows nothing, and tries again at every commit until the instance is there',
    async route => {
      const w = world()
      w.state.route = route
      const l = await watching(w)
      await w.commit('message.delivered')
      expect(w.count('connect')).toBe(2)
      w.state.route = 'live'
      w.shows({ kind: 'standing', value: stood('2') })
      await w.commit('message.delivered')
      expect(l.heard).toEqual([['exec-1', '2']])
    },
  )

  it('shows a watch opened later where the execution stands now, with no commit and no change: reading again after a break is the present (C403)', async () => {
    const w = world()
    const first = await watching(w)
    w.shows({ kind: 'standing', value: stood('3') })
    await settle()
    first.stop()
    const again = await watching(w)
    expect(again.heard).toEqual([['exec-1', '3']])
    expect(await w.loops.read(AT)).toMatchObject({ loop: { kind: 'driven', revision: '3' } })
  })

  it('says the basis changed once the record of the open execution reads after it did not: Session opens a run before Agent opens its record', async () => {
    const w = world()
    const kept = w.state.record
    w.state.record = fail(GONE)
    const l = await watching(w)
    expect(await w.loops.read(AT)).toEqual({ kind: 'unavailable' })
    await w.commit('message.delivered')
    expect([l.heard, w.count('connect')]).toEqual([[], 0])
    w.state.record = kept
    await w.commit('message.delivered')
    expect([l.heard, w.count('connect')]).toEqual([['changed'], 1])
    await w.commit('message.delivered')
    expect(l.heard).toEqual(['changed'])
  })

  it('says the basis changed when the instance ends what it shows, and tries again at the next commit', async () => {
    const w = world()
    const l = await watching(w)
    w.shows({ kind: 'ended', reason: 'retired' })
    await settle()
    expect(l.heard).toEqual(['changed'])
    await w.commit('message.delivered')
    expect(w.count('connect')).toBe(2)
  })

  it('follows the execution of the next run once a commit opens it, and nothing while none is open', async () => {
    const w = world()
    const l = await watching(w)
    w.shows({ kind: 'standing', value: stood('3') })
    await settle()
    w.state.work = succeed({ run: { kind: 'none' }, definition: { adopted: DEFINITION } })
    await w.commit('run.terminal')
    expect(w.signals.map(signal => signal.aborted)).toEqual([true])
    await w.commit('message.delivered')
    expect(w.count('connect')).toBe(1)
    w.shows({ kind: 'absent' })
    w.state.work = succeed({ run: active('exec-2'), definition: { adopted: DEFINITION } })
    await w.commit('run.started')
    w.shows({ kind: 'standing', value: stood('1') })
    await settle()
    expect(l.heard).toEqual([['exec-1', '3'], 'changed', 'changed', ['exec-2', '1']])
    expect(w.asked).toContainEqual({ standing: 'exec-2' })
  })

  it('stops: no more commits are heard, the instance is let go of, and nothing more is said', async () => {
    const w = world()
    const l = await watching(w)
    w.shows({ kind: 'standing', value: stood('3') })
    await settle()
    l.stop()
    expect(w.listening()).toBe(0)
    expect(w.signals.map(signal => signal.aborted)).toEqual([true])
    w.shows({ kind: 'standing', value: stood('4') })
    await settle()
    expect(l.heard).toEqual([['exec-1', '3']])
  })

  it('says nothing more once it stopped, also of an instance that goes on showing after it was let go of', async () => {
    const w = world()
    w.state.deaf = true
    const l = await watching(w)
    w.shows({ kind: 'standing', value: stood('3') })
    await settle()
    l.stop()
    w.shows({ kind: 'standing', value: stood('4') })
    await settle()
    expect(l.heard).toEqual([['exec-1', '3']])
    w.state.deaf = false
    w.shows({ kind: 'absent' })
  })

  it('closes when the work of the session can no longer be read at a commit that changes the basis', async () => {
    const w = world()
    const l = await watching(w)
    w.state.work = fail({ kind: 'denied', action: 'readWork' })
    await w.commit('run.terminal')
    expect(l.heard).toEqual(['closed'])
    expect(w.listening()).toBe(0)
  })
})
