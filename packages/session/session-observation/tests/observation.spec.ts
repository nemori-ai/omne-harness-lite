import { describe, expect, it } from 'vitest'
import {
  createSessionObservation,
  type SessionObservationEnd,
  type SessionObservationFrame,
} from '../src/index.ts'
import {
  ACCESS,
  FakeLog,
  ended,
  mainCall,
  message,
  movedAt,
  otherCall,
  settle,
  started,
  stream,
  world,
  type World,
} from './ports.ts'

type Frames = AsyncGenerator<SessionObservationFrame, SessionObservationEnd | undefined>

async function open(w: World, signal = new AbortController().signal): Promise<Frames> {
  const opened = await createSessionObservation(w.ports).open({ access: ACCESS, signal })
  if (opened.kind !== 'opened') throw new Error(`open answered ${opened.kind}`)
  return opened.frames
}

async function frame(frames: Frames): Promise<SessionObservationFrame> {
  const step = await frames.next()
  if (step.done === true) throw new Error(`ended: ${String(step.value)}`)
  return step.value
}

async function afterInterval(w: World, frames: Frames) {
  const step = frames.next()
  await settle()
  w.clock.elapse()
  return step
}

describe('the domain face', () => {
  it('open subscribes to the commit notices of this tenant and this session only', async () => {
    const w = world(new FakeLog(started('run_1')))
    await frame(await open(w))
    expect(w.notices.targets).toEqual([{ tenant: 'tenant-a', session: 'session-1' }])
  })

  it('open: a readable log opens, and the first frame is state', async () => {
    const w = world(new FakeLog(started('run_1'), message('hi')))
    const frames = await open(w)
    expect(await frame(frames)).toEqual({
      kind: 'state',
      run: 'run_1',
      revision: '2',
      phase: null,
      attempts: null,
      target: null,
      moved: movedAt('2'),
    })
  })

  it('open: refused, absent and invalid sessions answer the same denied', async () => {
    const answers = []
    for (const failure of [
      { kind: 'denied', action: 'history.begin' },
      { kind: 'invalid', field: 'session', reason: 'not a session id' },
    ] as const) {
      const log = new FakeLog()
      log.failures.begin = [failure]
      const w = world(log)
      answers.push(
        await createSessionObservation(w.ports).open({
          access: ACCESS,
          signal: new AbortController().signal,
        }),
      )
      expect(w.notices.active).toBe(0)
    }
    expect(answers).toEqual([{ kind: 'denied' }, { kind: 'denied' }])
  })

  it('open: a log that is not available answers unavailable', async () => {
    const log = new FakeLog()
    log.failures.begin = [{ kind: 'unavailable', owner: 'session', diagnostic: 'down' }]
    const w = world(log)
    expect(
      await createSessionObservation(w.ports).open({
        access: ACCESS,
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'unavailable' })
    expect(w.notices.active).toBe(0)
  })
})

describe('the run in progress', () => {
  it('a run that started is in progress; its own terminal ends it', async () => {
    const log = new FakeLog(started('run_1'))
    const w = world(log)
    const frames = await open(w)
    expect(await frame(frames)).toMatchObject({ run: 'run_1' })
    log.append(ended('run_1'))
    w.notices.commit('run.terminal')
    expect(await frame(frames)).toMatchObject({ run: null })
  })

  it('a terminal of another run leaves the run in progress', async () => {
    const log = new FakeLog(started('run_1'), started('run_2'), ended('run_1'))
    const w = world(log)
    const frames = await open(w)
    expect(await frame(frames)).toMatchObject({ run: 'run_2' })
    log.append(ended('run_0'))
    w.notices.commit('run.terminal')
    expect(await frame(frames)).toMatchObject({ revision: '4', run: 'run_2' })
  })

  it('reading backward, a run whose terminal came after it is not in progress', async () => {
    const w = world(new FakeLog(started('run_1'), message('a'), ended('run_1')))
    expect(await frame(await open(w))).toMatchObject({ run: null })
  })

  it('reading forward, a run that starts after the first locate is in progress', async () => {
    const log = new FakeLog(started('run_0'), ended('run_0'))
    const w = world(log)
    const frames = await open(w)
    expect(await frame(frames)).toMatchObject({ run: null })
    log.append(started('run_1'))
    w.notices.commit('run.started')
    expect(await frame(frames)).toMatchObject({ run: 'run_1' })
    expect(log.calls.map(call => call.face)).toEqual(['begin', 'since'])
  })
})

describe('the locate axis', () => {
  it('opened-idle: the first locate reads backward from the newest entry', async () => {
    const w = world(new FakeLog(started('run_1')))
    await open(w)
    expect(w.log.calls[0]).toMatchObject({
      face: 'begin',
      input: { from: null, direction: 'backward' },
    })
  })

  it('interval-idle: an interval that runs out locates, reading only the entries after the last one read', async () => {
    const log = new FakeLog(started('run_1'), mainCall('m-1'))
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    log.append(message('hi'))
    const step = await afterInterval(w, frames)
    expect(w.log.calls.at(-1)).toMatchObject({ face: 'since', input: { after: 'e2' } })
    expect(step.value).toMatchObject({ kind: 'state', revision: '3' })
    expect(await frame(frames)).toEqual({ kind: 'refreshing' })
  })

  it('notice-idle: a notice cancels the wait and locates; no refreshing, no attempt', async () => {
    const log = new FakeLog(started('run_1'))
    const w = world(log, { interval: 1000, backoff: 2 })
    const frames = await open(w)
    await frame(frames)
    const step = frames.next()
    await settle()
    log.append(message('hi'))
    w.notices.commit('message.user')
    expect((await step).value).toMatchObject({ kind: 'state', revision: '2' })
    const after = frames.next()
    await settle()
    expect(w.clock.waits).toEqual([1000, 1000])
    expect(w.clock.pending).toBe(1)
    w.clock.elapse()
    expect((await after).value).toEqual({ kind: 'refreshing' })
  })

  it('notice-busy (不丢唤醒): a notice while the locate reads is kept, and the locate runs again at once', async () => {
    const log = new FakeLog(started('run_1'))
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    const gate = log.hold()
    const first = frames.next()
    await settle()
    w.clock.elapse()
    await settle()
    expect(log.reads('since')).toBe(1)
    log.append(message('hi'))
    w.notices.commit('message.user')
    gate.release()
    expect((await first).value).toEqual({ kind: 'refreshing' })
    const second = frames.next()
    await settle()
    expect(w.clock.waits).toHaveLength(1)
    expect((await second).value).toMatchObject({ kind: 'state', revision: '2' })
  })

  it.each([
    ['session.model-selected', { model: '2' }],
    ['session.mode-changed', { mode: '2' }],
    ['session.permission-assigned', { mode: '2' }],
    ['session.workspace-changed', { places: '2' }],
    ['intake.taken-back', { queue: '2' }],
    ['extension.passage', { calls: '2' }],
    ['session.archived', { queue: '2', calls: '2' }],
    ['session.unarchived', {}],
  ])(
    'notice-standing: %s changes what the session stands at, so it locates and the state frame says what may have moved',
    async (kind, moved) => {
      const log = new FakeLog(started('run_1'))
      const w = world(log)
      const frames = await open(w)
      await frame(frames)
      const step = frames.next()
      await settle()
      log.append({ kind, payload: {} })
      w.notices.commit(kind)
      expect((await step).value).toEqual({
        kind: 'state',
        run: 'run_1',
        revision: '2',
        phase: null,
        attempts: null,
        target: null,
        moved: movedAt('1', moved),
      })
      expect(w.log.reads()).toBe(2)
    },
  )

  it('notice-missed: after a commit nobody told of, the next look and the next notice say that every reading may have moved', async () => {
    const log = new FakeLog(started('run_1'))
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    log.append({ kind: 'session.model-selected', payload: {} })
    const looked = await afterInterval(w, frames)
    expect(looked.value).toMatchObject({ revision: '2', moved: movedAt('2') })
    expect(await frame(frames)).toEqual({ kind: 'refreshing' })
    log.append({ kind: 'session.model-selected', payload: {} }, message('hi'))
    w.notices.commit('message.user')
    expect(await frame(frames)).toMatchObject({ revision: '4', moved: movedAt('4') })
    log.append(message('more'))
    w.notices.commit('message.user')
    expect(await frame(frames)).toMatchObject({ revision: '5', moved: movedAt('4') })
  })

  it('notice-unrelated: a notice whose kinds do not meet the set is ignored', async () => {
    const w = world(new FakeLog(started('run_1')))
    const frames = await open(w)
    await frame(frames)
    const step = frames.next()
    await settle()
    w.notices.commit('session.todo')
    await settle()
    expect(w.log.reads()).toBe(1)
    expect(w.clock.pending).toBe(1)
    w.clock.elapse()
    await step
  })

  it('result, no target, nothing new: no state frame, only refreshing', async () => {
    const w = world(new FakeLog(started('run_1')))
    const frames = await open(w)
    await frame(frames)
    expect((await afterInterval(w, frames)).value).toEqual({ kind: 'refreshing' })
  })

  it('result, log not available: counts as nothing new and goes on', async () => {
    const log = new FakeLog(started('run_1'))
    log.failures.since = [{ kind: 'unavailable', owner: 'session', diagnostic: 'busy' }]
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    expect((await afterInterval(w, frames)).value).toEqual({ kind: 'refreshing' })
    log.append(ended('run_1'))
    expect((await afterInterval(w, frames)).value).toMatchObject({ kind: 'state', run: null })
  })

  it('locate, the main call is the Model call for main: a tool call, a compaction call and an unassociated tool after it leave it', async () => {
    const log = new FakeLog(started('run_1'), mainCall('m-1'), otherCall('tool', 't-0', 'action'))
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    log.append(
      otherCall('tool', 't-1', 'action'),
      otherCall('model', 'm-c', 'compaction'),
      otherCall('tool', null, 'action'),
    )
    w.notices.commit('call.bound')
    expect(await frame(frames)).toMatchObject({ kind: 'state', revision: '6' })
    expect(w.model.asked).toEqual(['m-1', 'm-1'])
    expect(await Promise.race([frames.next(), settle().then(() => 'nothing more')])).toBe(
      'nothing more',
    )
  })

  it('locate, a call a node of the loop makes by the name of a model leaves the main call as it was, and is never asked about', async () => {
    const log = new FakeLog(started('run_1'), mainCall('m-1'))
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    log.append(otherCall('model', 'm-judge', 'named'))
    w.notices.commit('call.bound')
    expect(await frame(frames)).toMatchObject({ kind: 'state', run: 'run_1', revision: '3' })
    expect(w.model.asked).toEqual(['m-1', 'm-1'])
  })

  it('locate, a run with such calls alone: it is going on, and there is no stream to look at', async () => {
    const w = world(new FakeLog(started('run_1'), otherCall('model', 'm-judge', 'named')))
    expect(await frame(await open(w))).toMatchObject({ kind: 'state', run: 'run_1' })
    expect(w.model.asked).toEqual([])
  })

  it('notice-idle, kinds mixed: a notice with one kind of the set among others locates', async () => {
    const log = new FakeLog(started('run_1'))
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    log.append(message('hi'))
    w.notices.commit('session.todo', 'message.user')
    expect(await frame(frames)).toMatchObject({ kind: 'state', revision: '2' })
  })

  it('locate, reading backward goes on to the next page until it has the run and the main call, then stops', async () => {
    const log = new FakeLog(
      started('run_0'),
      ended('run_0'),
      started('run_1'),
      mainCall('m-1'),
      otherCall('tool', 't-1', 'action'),
      otherCall('tool', 't-2', 'action'),
    )
    const w = world(log)
    expect(await frame(await open(w))).toMatchObject({ run: 'run_1' })
    expect(w.model.asked).toEqual(['m-1'])
    expect(log.calls.map(call => call.face)).toEqual(['begin', 'next'])
  })

  it('locate, reading backward needs both the run and the main call, whichever comes first', async () => {
    const runFirst = new FakeLog(
      mainCall('m-1'),
      otherCall('tool', 't-1', 'action'),
      started('run_1'),
      otherCall('tool', 't-2', 'action'),
    )
    const w1 = world(runFirst)
    expect(await frame(await open(w1))).toMatchObject({ run: 'run_1' })
    expect(w1.model.asked).toEqual(['m-1'])
    const callFirst = new FakeLog(
      started('run_1'),
      otherCall('tool', 't-1', 'action'),
      mainCall('m-1'),
      otherCall('tool', 't-2', 'action'),
    )
    const w2 = world(callFirst)
    expect(await frame(await open(w2))).toMatchObject({ run: 'run_1' })
    expect(w2.model.asked).toEqual(['m-1'])
  })

  it('locate, reading backward, the next page not available: open answers unavailable', async () => {
    const log = new FakeLog(
      started('run_1'),
      mainCall('m-1'),
      otherCall('tool', 't-1', 'action'),
      otherCall('tool', 't-2', 'action'),
    )
    log.failures.next = [{ kind: 'unavailable', owner: 'session', diagnostic: 'busy' }]
    const w = world(log)
    expect(
      await createSessionObservation(w.ports).open({
        access: ACCESS,
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'unavailable' })
  })

  it('notice-idle, two notices before the loop looks: one locate', async () => {
    const log = new FakeLog(started('run_1'))
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    log.append(message('a'), message('b'))
    w.notices.commit('message.user')
    w.notices.commit('message.user')
    expect(await frame(frames)).toMatchObject({ kind: 'state', revision: '3' })
    void frames.next()
    await settle()
    expect(log.reads('since')).toBe(1)
  })

  it('locate, the page limit bounds the search for the main call, not for the run: the run is read on its own', async () => {
    const log = new FakeLog(
      started('run_1'),
      mainCall('m-1'),
      otherCall('tool', 't-1', 'action'),
      otherCall('tool', 't-2', 'action'),
      otherCall('tool', 't-3', 'action'),
    )
    log.pageSize = 1
    const w = world(log, {}, 2)
    expect(await frame(await open(w))).toMatchObject({ run: 'run_1', target: null, revision: '5' })
    expect(w.model.asked).toEqual([])
    expect(log.calls.map(call => call.face)).toEqual(['begin', 'next', 'begin'])
    expect(log.calls[2]?.input['kinds']).toEqual(['run.started', 'run.terminal'])
  })

  it('locate, the run read on its own goes on to the newest start, past the terminal of the run after it', async () => {
    const log = new FakeLog(
      started('run_1'),
      started('run_2'),
      ended('run_1'),
      otherCall('tool', 't-1', 'action'),
    )
    log.pageSize = 1
    const w = world(log, {}, 1)
    expect(await frame(await open(w))).toMatchObject({ run: 'run_2' })
    expect(log.calls.map(call => call.face)).toEqual(['begin', 'begin', 'next'])
  })

  it('locate, the run read on its own, the log not available: open answers unavailable', async () => {
    const log = new FakeLog(
      started('run_1'),
      started('run_2'),
      ended('run_1'),
      otherCall('tool', 't-1', 'action'),
    )
    log.pageSize = 1
    log.failures.next = [{ kind: 'unavailable', owner: 'session', diagnostic: 'busy' }]
    const w = world(log, {}, 1)
    expect(
      await createSessionObservation(w.ports).open({
        access: ACCESS,
        signal: new AbortController().signal,
      }),
    ).toEqual({ kind: 'unavailable' })
  })

  it('locate, reading forward goes on to the next page until the log is done', async () => {
    const log = new FakeLog(started('run_1'))
    const w = world(log)
    const frames = await open(w)
    expect(await frame(frames)).toMatchObject({ run: 'run_1' })
    log.append(
      otherCall('tool', 't-1', 'action'),
      otherCall('tool', 't-2', 'action'),
      ended('run_1'),
    )
    w.notices.commit('run.terminal')
    expect(await frame(frames)).toMatchObject({ run: null })
    expect(log.calls.map(call => call.face)).toEqual(['begin', 'since', 'next'])
  })

  it('result, pages full before the run: what was read of the calls stands, and the run is read on its own', async () => {
    const log = new FakeLog(
      started('run_1'),
      mainCall('m-1'),
      message('a'),
      message('b'),
      message('c'),
    )
    log.pageSize = 1
    const w = world(log, {}, 1)
    expect(await frame(await open(w))).toMatchObject({ run: 'run_1', revision: '5' })
    expect(w.model.asked).toEqual(['m-1'])
    expect(log.reads()).toBe(2)
  })

  it('result, own cursor invalid: the cursor is dropped and the next locate reads backward', async () => {
    const log = new FakeLog(started('run_1'))
    log.failures.since = [{ kind: 'invalid', field: 'from', reason: 'expired' }]
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    expect((await afterInterval(w, frames)).value).toEqual({ kind: 'refreshing' })
    await afterInterval(w, frames)
    expect(log.calls.map(call => call.face)).toEqual(['begin', 'since', 'begin'])
  })

  it('result, own cursor invalid, then the paging cursor of the backward read invalid too: nothing new, the observation goes on', async () => {
    const log = new FakeLog(started('run_1'), ended('run_1'), started('run_2'))
    log.pageSize = 1
    log.failures.since = [{ kind: 'invalid', field: 'from', reason: 'expired' }]
    log.failures.next = [
      undefined as never,
      undefined as never,
      { kind: 'invalid', field: 'cursor', reason: 'expired' },
    ]
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    expect((await afterInterval(w, frames)).value).toEqual({ kind: 'refreshing' })
    expect(await afterInterval(w, frames)).toEqual({ done: false, value: { kind: 'refreshing' } })
    expect((await afterInterval(w, frames)).done).toBe(false)
    expect(log.calls.map(call => call.face)).toEqual([
      'begin',
      'next',
      'next',
      'since',
      'begin',
      'next',
      'begin',
      'next',
      'next',
    ])
  })

  it('result, log read denied: ends with denied', async () => {
    const log = new FakeLog(started('run_1'))
    log.failures.since = [{ kind: 'denied', action: 'history.since' }]
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    expect(await afterInterval(w, frames)).toEqual({ done: true, value: 'denied' })
    expect(w.notices.active).toBe(0)
  })

  it('result, any other failure of the log, a quarantined session: ends with unavailable', async () => {
    const log = new FakeLog(started('run_1'))
    log.failures.since = [{ kind: 'quarantined', diagnostic: 'held' }]
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    expect(await afterInterval(w, frames)).toEqual({ done: true, value: 'unavailable' })
  })

  it('result, another invalid answer: ends with unavailable', async () => {
    const log = new FakeLog(started('run_1'))
    log.failures.since = [{ kind: 'invalid', field: 'from', reason: 'expired' }]
    log.failures.begin = [
      undefined as never,
      { kind: 'invalid', field: 'pageBytes', reason: 'bad' },
    ]
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    await afterInterval(w, frames)
    expect(await afterInterval(w, frames)).toEqual({ done: true, value: 'unavailable' })
  })
})

describe('abort', () => {
  it('an abort while waiting ends the frames without a reason and leaves no notice, wait or read', async () => {
    const controller = new AbortController()
    const w = world(new FakeLog(started('run_1')))
    const frames = await open(w, controller.signal)
    await frame(frames)
    const step = frames.next()
    await settle()
    expect(w.clock.pending).toBe(1)
    controller.abort()
    expect(await step).toEqual({ done: true, value: undefined })
    expect([w.notices.active, w.clock.pending, w.log.reads()]).toEqual([0, 0, 1])
  })

  it('an abort while the locate reads drops its result and ends', async () => {
    const controller = new AbortController()
    const log = new FakeLog(started('run_1'))
    const w = world(log)
    const frames = await open(w, controller.signal)
    await frame(frames)
    const gate = log.hold()
    const step = afterInterval(w, frames)
    await settle()
    controller.abort()
    log.append(ended('run_1'))
    gate.release()
    expect(await step).toEqual({ done: true, value: undefined })
    expect([w.notices.active, w.clock.pending]).toEqual([0, 0])
  })

  it('an abort while the locate reads a new main call: the Model is not asked and no stream is observed', async () => {
    const controller = new AbortController()
    const log = new FakeLog(started('run_1'))
    const w = world(log)
    w.model.answer('m-1', stream('s1'))
    const frames = await open(w, controller.signal)
    await frame(frames)
    log.append(mainCall('m-1'))
    const gate = log.hold()
    const step = afterInterval(w, frames)
    await settle()
    controller.abort()
    gate.release()
    expect(await step).toEqual({ done: true, value: undefined })
    await settle()
    expect(w.model.asked).toEqual([])
    expect([w.model.open, w.notices.active, w.clock.pending]).toEqual([0, 0, 0])
  })

  it('an abort while the Model is asked for the current stream: no stream is observed', async () => {
    const controller = new AbortController()
    const log = new FakeLog(started('run_1'))
    const w = world(log)
    const asked = w.model.hold('m-1', stream('s1'))
    const frames = await open(w, controller.signal)
    await frame(frames)
    log.append(mainCall('m-1'))
    const step = afterInterval(w, frames)
    await settle()
    controller.abort()
    asked.release()
    expect(await step).toEqual({ done: true, value: undefined })
    await settle()
    expect([w.model.open, w.notices.active, w.clock.pending]).toEqual([0, 0, 0])
  })

  it('an abort while open reads the log: it opens, and the frames end at once without a reason', async () => {
    const controller = new AbortController()
    const log = new FakeLog(started('run_1'), mainCall('m-1'))
    const w = world(log)
    const gate = log.hold()
    const opening = createSessionObservation(w.ports).open({
      access: ACCESS,
      signal: controller.signal,
    })
    await settle()
    controller.abort()
    gate.release()
    const opened = await opening
    if (opened.kind !== 'opened') throw new Error(`open answered ${opened.kind}`)
    expect(await opened.frames.next()).toEqual({ done: true, value: undefined })
    expect(w.model.asked).toEqual([])
    expect([w.notices.active, w.clock.pending, w.log.reads()]).toEqual([0, 0, 1])
  })

  it('an observer that stops reading the frames leaves no notice behind', async () => {
    const w = world(new FakeLog(started('run_1')))
    const frames = await open(w)
    await frame(frames)
    await frames.return(undefined)
    expect(w.notices.active).toBe(0)
  })
})

describe('the refresh budget', () => {
  it('interval-driven locates back off by the policy up to 30 times the interval', async () => {
    const w = world(new FakeLog(started('run_1')), { interval: 100, backoff: 10, maxAttempts: 10 })
    const frames = await open(w)
    await frame(frames)
    for (let i = 0; i < 4; i++) await afterInterval(w, frames)
    expect(w.clock.waits).toEqual([100, 1000, 3000, 3000])
  })

  it('maxAttempts interval-driven locates without anything new end with refresh-exhausted', async () => {
    const w = world(new FakeLog(started('run_1')), { interval: 100, maxAttempts: 2 })
    const frames = await open(w)
    await frame(frames)
    await afterInterval(w, frames)
    await afterInterval(w, frames)
    expect(await frames.next()).toEqual({ done: true, value: 'refresh-exhausted' })
    expect(w.notices.active).toBe(0)
  })

  it('the accumulated waiting reaching the deadline ends with refresh-exhausted', async () => {
    const w = world(new FakeLog(started('run_1')), { interval: 100, backoff: 1, deadline: 200 })
    const frames = await open(w)
    await frame(frames)
    await afterInterval(w, frames)
    await afterInterval(w, frames)
    expect(await frames.next()).toEqual({ done: true, value: 'refresh-exhausted' })
  })

  it('an interval below the floor is clamped to 100 ms with a diagnostic', async () => {
    const w = world(new FakeLog(started('run_1')), { interval: 5 })
    const frames = await open(w)
    await frame(frames)
    await afterInterval(w, frames)
    expect(w.clock.waits[0]).toBe(100)
    expect(w.diagnostics).toEqual([
      { code: 'observation.policy-clamped', detail: expect.stringContaining('5 ms') },
    ])
  })

  it('an interval at the floor stands, with no diagnostic', async () => {
    const w = world(new FakeLog(started('run_1')), { interval: 100 })
    const frames = await open(w)
    await frame(frames)
    await afterInterval(w, frames)
    expect(w.clock.waits[0]).toBe(100)
    expect(w.diagnostics).toEqual([])
  })

  it('without notices, a new commit is seen within one interval', async () => {
    const log = new FakeLog(started('run_1'))
    const w = world(log)
    const frames = await open(w)
    await frame(frames)
    log.append(ended('run_1'))
    expect((await afterInterval(w, frames)).value).toMatchObject({ kind: 'state', run: null })
  })
})

describe('a page that says it is the last', () => {
  type Page = Awaited<ReturnType<World['ports']['history']['begin']>>

  function marked(
    w: World,
    face: 'begin' | 'since',
    marks: Readonly<{ exhausted: boolean; next: string | null }>,
  ): World {
    const remark = (read: Page): Page => ('ok' in read ? { ok: { ...read.ok, ...marks } } : read)
    const { history } = w.ports
    return {
      ...w,
      ports: {
        ...w.ports,
        history: {
          begin: async input => {
            const read = await history.begin(input)
            return face === 'begin' ? remark(read) : read
          },
          since: async input => {
            const read = await history.since(input)
            return face === 'since' ? remark(read) : read
          },
          next: input => history.next(input),
        },
      },
    }
  }

  const soon = <T>(next: Promise<T>) =>
    Promise.race([next, settle().then(() => 'nothing' as const)])

  it.each([
    ['exhausted, though it names a next page', { exhausted: true, next: 'elsewhere' }],
    ['not exhausted, though it names no next page', { exhausted: false, next: null }],
  ])('reading backward, a page that is %s ends the read', async (_, marks) => {
    const log = new FakeLog(started('run_1'), mainCall('m-1'))
    log.pageSize = 1
    const w = marked(world(log), 'begin', marks)
    expect(await frame(await open(w))).toMatchObject({ run: null })
    expect(w.model.asked).toEqual(['m-1'])
    expect(log.reads('next')).toBe(0)
  })

  it.each([
    ['exhausted, though it names a next page', { exhausted: true, next: 'elsewhere' }],
    ['not exhausted, though it names no next page', { exhausted: false, next: null }],
  ])('reading forward, a page that is %s ends the read', async (_, marks) => {
    const log = new FakeLog(started('run_0'), ended('run_0'))
    const w = marked(world(log), 'since', marks)
    const frames = await open(w)
    expect(await frame(frames)).toMatchObject({ run: null })
    log.append(started('run_1'), started('run_2'))
    log.pageSize = 1
    w.notices.commit('run.started')
    expect(await soon(frames.next())).toMatchObject({ value: { kind: 'state', run: 'run_1' } })
    expect(log.reads('next')).toBe(0)
  })
})

describe('the waits of an observation', () => {
  it('the wait that bounds the question to the Model is cancelled once the Model answers', async () => {
    const log = new FakeLog(started('run_1'))
    const w = world(log)
    w.model.answer('m-1', stream('s1'))
    const frames = await open(w)
    await frame(frames)
    log.append(mainCall('m-1'))
    expect(await afterInterval(w, frames)).toMatchObject({
      value: { kind: 'state', target: { projection: 'model-output-v1' } },
    })
    expect(w.model.asked).toEqual(['m-1'])
    expect(w.clock.waits).toEqual([1000, 5000])
    expect(w.clock.pending).toBe(0)
  })

  it('an abort while the Model has not answered does not turn the cancelled wait into a timeout', async () => {
    const controller = new AbortController()
    const log = new FakeLog(started('run_1'))
    const w = world(log)
    w.model.answer('m-1', 'hang')
    const frames = await open(w, controller.signal)
    await frame(frames)
    log.append(mainCall('m-1'))
    void afterInterval(w, frames)
    await settle()
    expect(w.model.asked).toEqual(['m-1'])
    controller.abort()
    await settle()
    expect(w.diagnostics).toEqual([])
    expect([w.notices.active, w.clock.pending]).toEqual([0, 0])
  })
})
