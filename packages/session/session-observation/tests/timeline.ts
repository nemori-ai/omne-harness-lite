import {
  createSessionObservation,
  DEFAULT_OBSERVATION_REFRESH_POLICY,
  type ObservationRefreshPolicy,
  type SessionObservationEnd,
  type SessionObservationFrame,
  type SessionObservationPorts,
} from '../src/index.ts'
import {
  ACCESS,
  FakeLog,
  FakeModel,
  FakeNotices,
  ended,
  invocation,
  mainCall,
  message,
  snapshot,
  started,
} from './ports.ts'

/** One main call on a clock: when the log binds it, when the Model accepts it, publishes its stream and ends it. */
export type Turn = Readonly<{
  name: string
  input: number
  bound: number
  accept: number
  publish: number
  end: number
  breakAt?: number
}>

export type Answer = 'not-accepted' | 'accepted' | 'stream' | 'settled'

export type Told = Readonly<{
  asks: readonly Readonly<{ at: number; name: string; answer: Answer }>[]
  subscriptions: readonly Readonly<{ at: number; ref: string }>[]
  frames: readonly Readonly<{ at: number; frame: SessionObservationFrame }>[]
  end: Readonly<{ at: number; reason: SessionObservationEnd | undefined }> | null
  logReads: readonly number[]
}>

type Timer = { at: number; order: number; resolve: (value: 'elapsed' | 'cancelled') => void }

class VirtualClock {
  now = 0
  #order = 0
  #timers: Timer[] = []

  wait = (milliseconds: number, signal: AbortSignal): Promise<'elapsed' | 'cancelled'> =>
    new Promise(resolve => {
      if (signal.aborted) return resolve('cancelled')
      const timer = { at: this.now + milliseconds, order: this.#order++, resolve }
      this.#timers.push(timer)
      signal.addEventListener('abort', () => {
        this.#timers = this.#timers.filter(other => other !== timer)
        resolve('cancelled')
      })
    })

  #first(): Timer | undefined {
    return this.#timers.reduce<Timer | undefined>(
      (best, timer) =>
        best === undefined ||
        timer.at < best.at ||
        (timer.at === best.at && timer.order < best.order)
          ? timer
          : best,
      undefined,
    )
  }

  due(): number | undefined {
    return this.#first()?.at
  }

  fire(): void {
    const first = this.#first()
    if (first === undefined) return
    this.#timers = this.#timers.filter(other => other !== first)
    this.now = first.at
    first.resolve('elapsed')
  }
}

export const streamOf = (turn: Turn): string => `s-${turn.name}`

export function answerAt(turn: Turn | undefined, at: number): Answer {
  if (turn === undefined) return 'settled'
  if (at < turn.accept) return 'not-accepted'
  if (at < turn.publish) return 'accepted'
  return at < turn.end ? 'stream' : 'settled'
}

async function quiesce(): Promise<void> {
  for (let i = 0; i < 4; i++) await new Promise(resolve => setImmediate(resolve))
}

/** Runs the observation over the turns on a virtual clock: scripted events and waits are let through one at a time, in time order. */
export async function play(
  turns: readonly Turn[],
  until: number,
  policy: Partial<ObservationRefreshPolicy> = {},
): Promise<Told> {
  const clock = new VirtualClock()
  const log = new FakeLog(started('run_0'), mainCall('m-0'), ended('run_0'))
  const notices = new FakeNotices(log)
  const model = new FakeModel()
  const byReference = new Map(turns.map(turn => [invocation(turn.name) as string, turn]))
  const asks: { at: number; name: string; answer: Answer }[] = []
  const subscriptions: { at: number; ref: string }[] = []
  const frames: { at: number; frame: SessionObservationFrame }[] = []
  const logReads: number[] = []
  const observer = model.ports().observer
  const history = log.history()
  const reading =
    <I, O>(read: (input: I) => O) =>
    (input: I): O => {
      logReads.push(clock.now)
      return read(input)
    }
  const ports: SessionObservationPorts<string> = {
    history: {
      begin: reading(history.begin),
      next: reading(history.next),
      since: reading(history.since),
    },
    streams: {
      current: input => {
        const turn = byReference.get(input.reference)
        const answer = answerAt(turn, clock.now)
        asks.push({ at: clock.now, name: turn?.name ?? 'm-0', answer })
        if (answer === 'not-accepted')
          return Promise.resolve({
            failure: { kind: 'invalid', field: 'reference', reason: 'not-accepted' },
          })
        const current = answer === 'stream' && turn !== undefined ? { ref: streamOf(turn) } : null
        const phase = answer === 'stream' ? 'running' : answer
        return Promise.resolve({ ok: { state: { phase }, current } } as never)
      },
    },
    observer: {
      observe: input => {
        const stream = observer.observe(input)
        subscriptions.push({ at: clock.now, ref: String(input.ref) })
        model.stream(String(input.ref)).push(snapshot(String(input.ref), 1))
        return stream
      },
    },
    notices: notices.port,
    wait: clock.wait,
    policy: { ...DEFAULT_OBSERVATION_REFRESH_POLICY, ...policy },
    locatePages: 4,
    historyKinds: ['message.user', 'message.assistant', 'run.started', 'run.terminal'],
    diagnose: () => undefined,
  }

  const events: { at: number; order: number; run: () => void }[] = []
  const at = (time: number, run: () => void): void => {
    if (Number.isFinite(time)) events.push({ at: time, order: events.length, run })
  }
  const commit = (kind: string, ...entries: Parameters<FakeLog['append']>): void => {
    log.append(...entries)
    notices.commit(kind)
  }
  const live = (turn: Turn) =>
    model.streams.filter(stream => stream.ref === streamOf(turn) && !stream.signal.aborted)
  for (const turn of turns) {
    const run = `run_${turn.name}`
    at(turn.input, () => commit('message.user', message('hi')))
    at(turn.input + 5, () => commit('run.started', started(run)))
    at(turn.bound, () => commit('call.bound', mainCall(turn.name)))
    at(turn.breakAt ?? Infinity, () => live(turn).at(-1)?.fail(new Error('the subscription broke')))
    at(turn.end, () => {
      for (const stream of live(turn)) stream.push({ kind: 'ended', reason: 'source-closed' })
    })
    at(turn.end + 10, () =>
      commit('message.assistant', { kind: 'message.assistant', payload: { text: 'reply' } }),
    )
    at(turn.end + 20, () => commit('run.terminal', ended(run)))
  }
  events.sort((a, b) => a.at - b.at || a.order - b.order)

  const controller = new AbortController()
  const opened = await createSessionObservation(ports).open({
    access: ACCESS,
    signal: controller.signal,
  })
  if (opened.kind !== 'opened') throw new Error(`open answered ${opened.kind}`)
  let end: Told['end'] = null
  let done = false
  void (async () => {
    for (;;) {
      const step = await opened.frames.next()
      if (step.done === true) {
        if (!controller.signal.aborted) end = { at: clock.now, reason: step.value }
        done = true
        return
      }
      frames.push({ at: clock.now, frame: step.value })
    }
  })()

  for (;;) {
    await quiesce()
    if (done) break
    const timer = clock.due()
    const event = events[0]
    const eventFirst = event !== undefined && (timer === undefined || event.at <= timer)
    const next = eventFirst ? event.at : timer
    if (next === undefined || next > until) break
    if (eventFirst) {
      clock.now = event.at
      events.shift()
      event.run()
    } else clock.fire()
  }
  controller.abort()
  await quiesce()
  return { asks, subscriptions, frames, end, logReads }
}
