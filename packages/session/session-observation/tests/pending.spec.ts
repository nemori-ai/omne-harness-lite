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
  settle,
  snapshot,
  started,
  stream,
  world,
  type World,
} from './ports.ts'
import { play, streamOf, type Turn } from './timeline.ts'

type Watch = Readonly<{
  seen: SessionObservationFrame[]
  end(): Readonly<{ reason: SessionObservationEnd | undefined }> | undefined
  stop(): void
}>

async function watch(w: World): Promise<Watch> {
  const controller = new AbortController()
  const opened = await createSessionObservation(w.ports).open({
    access: ACCESS,
    signal: controller.signal,
  })
  if (opened.kind !== 'opened') throw new Error(`open answered ${opened.kind}`)
  const seen: SessionObservationFrame[] = []
  let end: ReturnType<Watch['end']>
  void (async () => {
    for (;;) {
      const step = await opened.frames.next()
      if (step.done === true) {
        end = { reason: step.value }
        return
      }
      seen.push(step.value)
    }
  })()
  await settle()
  return { seen, end: () => end, stop: () => controller.abort() }
}

async function elapse(w: World, times = 1): Promise<void> {
  for (let i = 0; i < times; i++) {
    w.clock.elapse()
    await settle()
  }
}

// A limit for answers that no wait between two looks equals, so `waits` leaves out the waits for answers alone.
const ANSWER_LIMIT = 4_999
const worldOf = (log: FakeLog, policy: Parameters<typeof world>[1] = {}): World =>
  world(log, { currentTimeout: ANSWER_LIMIT, ...policy })
const waits = (w: World): number[] => w.clock.waits.filter(ms => ms !== ANSWER_LIMIT)
const kinds = (frames: readonly SessionObservationFrame[]): string[] =>
  frames.map(frame => frame.kind)

const notAccepted = { failure: { kind: 'invalid', reason: 'not-accepted' } } as const
const without = (phase: string) => ({ ok: { state: { phase }, current: null } })

const IDLE = 20_000
const short: Turn = {
  name: 'm-1',
  input: IDLE,
  bound: IDLE + 4_000,
  accept: IDLE + 4_300,
  publish: IDLE + 4_450,
  end: IDLE + 7_450,
}

describe('the answers of the Model without a stream', () => {
  it.each([
    ['registered but not accepted', notAccepted],
    ['accepted, not dispatched yet', without('accepted')],
    ['running with no stream', without('running')],
    ['between two dispatches', without('retry-decision')],
    [
      'not available',
      { failure: { kind: 'unavailable', dependency: 'model', diagnostic: 'busy' } },
    ],
  ] as const)(
    '%s: a stream may still come; asked again at the short interval, with no refreshing and no attempt',
    async (_name, answer) => {
      const w = worldOf(new FakeLog(started('run_1'), mainCall('m-1')))
      w.model.answer('m-1', answer as never, answer as never, stream('s1'))
      const reads = () => w.log.reads()
      const seen = await watch(w)
      const before = reads()
      await elapse(w, 2)
      expect(waits(w)).toEqual([200, 200])
      expect(reads()).toBe(before)
      expect(w.model.asked).toEqual(['m-1', 'm-1', 'm-1'])
      expect(w.model.open).toBe(1)
      expect(kinds(seen.seen)).not.toContain('refreshing')
      expect(seen.seen.at(-1)).toMatchObject({ kind: 'state', target: {}, phase: 'running' })
      seen.stop()
    },
  )

  it('settled with no stream: none will come; the refresh interval, refreshing and an attempt', async () => {
    const w = worldOf(new FakeLog(started('run_1'), mainCall('m-1')))
    w.model.answer('m-1', without('settled'))
    const seen = await watch(w)
    await elapse(w)
    expect(waits(w)).toEqual([1000, 1500])
    expect(kinds(seen.seen)).toEqual(['state', 'refreshing'])
    seen.stop()
  })

  it('no answer in time: the wait for the answer is taken off the window', async () => {
    const w = world(new FakeLog(started('run_1'), mainCall('m-1')), { pendingWindow: 5000 })
    w.model.answer('m-1', 'hang')
    const seen = await watch(w)
    expect(w.clock.waits).toEqual([5000])
    await elapse(w)
    expect(w.diagnostics).toEqual([{ code: 'observation.current-timeout', detail: 'm-1' }])
    expect(w.clock.waits).toEqual([5000, 1000])
    seen.stop()
  })

  it('no answer in time with the window not spent: a stream may still come, asked again at the short interval', async () => {
    const w = world(new FakeLog(started('run_1'), mainCall('m-1')), { pendingWindow: 5200 })
    w.model.answer('m-1', 'hang', stream('s1'))
    const seen = await watch(w)
    await elapse(w, 2)
    expect(w.clock.waits).toEqual([5000, 200, 5000])
    expect(w.model.open).toBe(1)
    expect(kinds(seen.seen)).not.toContain('refreshing')
    seen.stop()
  })

  it('an answer that tells nothing about the call leaves what is known of it: the phase does not go back to empty', async () => {
    const w = worldOf(new FakeLog(started('run_1'), mainCall('m-1')))
    const unavailable = {
      failure: { kind: 'unavailable', dependency: 'model', diagnostic: 'busy' },
    }
    w.model.answer('m-1', without('accepted'), unavailable as never, 'hang', notAccepted)
    const seen = await watch(w)
    await elapse(w, 4)
    expect(w.model.asked).toHaveLength(4)
    expect(seen.seen).toMatchObject([{ kind: 'state', phase: 'accepted' }])
    seen.stop()
  })

  it.each([
    ['denied', { failure: { kind: 'denied', action: 'observe' } }, 'denied'],
    ['an invalid reference', { failure: { kind: 'invalid', reason: 'malformed' } }, 'unavailable'],
  ] as const)('%s at the short interval ends the observation', async (_name, answer, reason) => {
    const w = worldOf(new FakeLog(started('run_1'), mainCall('m-1')))
    w.model.answer('m-1', notAccepted, answer as never)
    const seen = await watch(w)
    await elapse(w)
    expect(seen.end()).toEqual({ reason })
    seen.stop()
  })
})

describe('the window', () => {
  it('once the window is spent the refresh takes over: its interval, refreshing and attempts', async () => {
    const w = worldOf(new FakeLog(started('run_1'), mainCall('m-1')), { pendingWindow: 600 })
    w.model.fallback = notAccepted as never
    const seen = await watch(w)
    await elapse(w, 4)
    expect(waits(w)).toEqual([200, 200, 200, 1000, 1500])
    expect(kinds(seen.seen)).toEqual(['state', 'refreshing'])
    seen.stop()
  })

  it('a window of zero never asks at the short interval', async () => {
    const w = worldOf(new FakeLog(started('run_1'), mainCall('m-1')), { pendingWindow: 0 })
    w.model.fallback = notAccepted as never
    const seen = await watch(w)
    await elapse(w)
    expect(waits(w)).toEqual([1000, 1500])
    seen.stop()
  })

  it('a short interval below the floor is clamped to 100 ms with a diagnostic', async () => {
    const w = worldOf(new FakeLog(started('run_1'), mainCall('m-1')), { pendingInterval: 5 })
    w.model.fallback = notAccepted as never
    const seen = await watch(w)
    expect(waits(w)).toEqual([100])
    expect(w.diagnostics).toEqual([
      {
        code: 'observation.policy-clamped',
        detail: 'pendingInterval 5 ms is below the floor 100 ms',
      },
    ])
    seen.stop()
  })

  it('a short interval at the floor is taken as it is', async () => {
    const w = worldOf(new FakeLog(started('run_1'), mainCall('m-1')), { pendingInterval: 100 })
    w.model.fallback = notAccepted as never
    const seen = await watch(w)
    expect(waits(w)).toEqual([100])
    expect(w.diagnostics).toEqual([])
    seen.stop()
  })

  it('a new main call opens a new window and starts the refresh over', async () => {
    const log = new FakeLog(started('run_1'), mainCall('m-1'))
    const w = worldOf(log, { pendingWindow: 400 })
    w.model.fallback = notAccepted as never
    const seen = await watch(w)
    await elapse(w, 4)
    expect(waits(w)).toEqual([200, 200, 1000, 1500, 2250])
    log.append(mainCall('m-2'))
    w.notices.commit('call.bound')
    await settle()
    await elapse(w, 2)
    expect(waits(w).slice(5)).toEqual([200, 200, 1000])
    expect(kinds(seen.seen).filter(kind => kind === 'refreshing')).toHaveLength(2)
    seen.stop()
  })

  it('a stream that ended while the call is not settled opens a new window: the next stream is subscribed at the short interval', async () => {
    const w = worldOf(new FakeLog(started('run_1'), mainCall('m-1')))
    w.model.answer('m-1', stream('s1'))
    const seen = await watch(w)
    w.model.stream('s1').push(snapshot('s1', 1))
    await settle()
    w.model.stream('s1').push({ kind: 'ended', reason: 'producer-ended', value: null })
    await settle()
    w.model.answer('m-1', without('retry-decision'), stream('s2', 'running'))
    await elapse(w, 2)
    expect(waits(w)).toEqual([200, 200])
    expect(w.model.streams.map(each => each.ref)).toEqual(['s1', 's2'])
    seen.stop()
  })
})

describe('the state frame belongs to the main call', () => {
  it('a new main call the Model has not accepted: phase and progress are empty, not those of the call before', async () => {
    const log = new FakeLog(started('run_1'), mainCall('m-1'), ended('run_1'))
    const w = worldOf(log)
    w.model.answer('m-1', without('settled'))
    const seen = await watch(w)
    expect(seen.seen.at(-1)).toMatchObject({ kind: 'state', phase: 'settled' })
    log.append(started('run_2'), mainCall('m-2'))
    w.model.answer('m-2', notAccepted, notAccepted, without('accepted'))
    w.notices.commit('call.bound')
    await settle()
    expect(seen.seen.at(-1)).toMatchObject({ kind: 'state', run: 'run_2', phase: null })
    await elapse(w, 2)
    expect(seen.seen.at(-1)).toMatchObject({ kind: 'state', run: 'run_2', phase: 'accepted' })
    seen.stop()
  })
})

describe('a turn on the clock (#2118)', () => {
  it('a short reply after the observation idled: subscribed within the short interval of the publication, by asking the Model alone', async () => {
    const told = await play([short], short.end + 5_000)
    const mine = told.asks.filter(ask => ask.name === 'm-1' && ask.at <= short.publish + 200)
    expect(mine.map(ask => [ask.at - short.bound, ask.answer])).toEqual([
      [0, 'not-accepted'],
      [200, 'not-accepted'],
      [400, 'accepted'],
      [600, 'stream'],
    ])
    expect(told.subscriptions).toEqual([{ at: short.bound + 600, ref: streamOf(short) }])
    expect(told.logReads.filter(at => at > short.bound && at <= short.bound + 600)).toEqual([])
    const between = told.frames.filter(each => each.at >= short.bound && each.at < short.end)
    expect(between.map(each => each.frame.kind)).not.toContain('refreshing')
    expect(between.map(each => each.frame.kind)).toContain('snapshot')
  })

  it('a reply shorter than the refresh interval: subscribed with the window, never without it', async () => {
    const brief: Turn = { ...short, end: short.publish + 500 }
    const told = await play([brief], brief.end + 5_000)
    expect(told.subscriptions).toEqual([{ at: brief.bound + 600, ref: streamOf(brief) }])
    const refreshOnly = await play([brief], brief.end + 5_000, { pendingWindow: 0 })
    expect(refreshOnly.asks.map(ask => ask.answer)).not.toContain('stream')
    expect(refreshOnly.subscriptions).toEqual([])
  })

  it('a call the Model never accepts: a window of asks, then the refresh, then refresh-exhausted', async () => {
    const never: Turn = { ...short, accept: Infinity, publish: Infinity, end: Infinity }
    const told = await play([never], 60 * 60 * 1000)
    const mine = told.asks.filter(ask => ask.name === 'm-1')
    const inWindow = mine.filter(ask => ask.at <= never.bound + 30_000)
    expect(inWindow).toHaveLength(151)
    expect(mine.length - inWindow.length).toBe(60)
    expect(told.end?.reason).toBe('refresh-exhausted')
  })

  it('a subscription that broke mid-stream is taken up again: the stream is observed twice and never asked for anew', async () => {
    const broken: Turn = { ...short, end: short.publish + 20_000, breakAt: short.publish + 2_000 }
    const told = await play([broken], broken.end + 1_000)
    expect(told.subscriptions.map(each => each.ref)).toEqual([streamOf(broken), streamOf(broken)])
    const again = told.subscriptions.at(-1)?.at ?? 0
    expect(again - (broken.breakAt ?? 0)).toBe(1500)
    expect(told.asks.filter(ask => ask.at > broken.publish + 200 && ask.at < broken.end)).toEqual(
      [],
    )
  })
})
