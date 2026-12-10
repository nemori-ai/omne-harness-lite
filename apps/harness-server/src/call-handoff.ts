export type CallRef = Readonly<{ step: string; position: number }>
export type CallId = string
export const callIdOf = ({ step, position }: CallRef): CallId => `${step}/${String(position)}`

export type CallOutcome<R> = Readonly<{ kind: 'done'; result: R }> | Readonly<{ kind: 'unknown' }>

export type HandoffMessage<Q, R> =
  | Readonly<{ t: 'offer'; call: CallId; slot: string; request: Q }>
  | Readonly<{ t: 'result'; call: CallId; outcome: CallOutcome<R> }>
  | Readonly<{ t: 'cancel'; call: CallId; slot: string }>

export type Intent<Q, R> = CallRef &
  Readonly<{
    call: CallId
    slot: string
    request: Q
    state: 'intended' | 'consumed' | 'cancelled'
    outcome?: CallOutcome<R>
  }>

export type SessionCallStore<Q, R> = Readonly<{
  read(): Promise<readonly Intent<Q, R>[]>
  commit(changed: readonly Intent<Q, R>[]): Promise<void>
}>

export type Fed<R> = Readonly<{ position: number; outcome: CallOutcome<R> }>

type Planned<Q> = Readonly<{ slot: string; request: Q }>

/** One thing at a time under a key: what reads a record and then writes it is not cut in between. */
class Turns {
  readonly #last = new Map<string, Promise<unknown>>()

  run<T>(key: string, work: () => Promise<T>): Promise<T> {
    const mine = (this.#last.get(key) ?? Promise.resolve()).then(work, work)
    const settled = mine.catch(() => undefined)
    this.#last.set(key, settled)
    void settled.then(() => {
      if (this.#last.get(key) === settled) this.#last.delete(key)
    })
    return mine
  }
}

export class SessionCalls<Q, R> {
  readonly #store: SessionCallStore<Q, R>
  readonly #send: (message: HandoffMessage<Q, R>) => void
  readonly #turns = new Turns()

  constructor(store: SessionCallStore<Q, R>, send: (message: HandoffMessage<Q, R>) => void) {
    this.#store = store
    this.#send = send
  }

  /** Records the calls of a step in one commit; a step that has calls already keeps them as they are. */
  intend(step: string, calls: readonly Planned<Q>[]): Promise<readonly CallId[]> {
    return this.#turns.run('', () => this.#intend(step, calls))
  }

  async #intend(step: string, calls: readonly Planned<Q>[]): Promise<readonly CallId[]> {
    const known = (await this.#store.read()).filter(intent => intent.step === step)
    if (known.length > 0) return known.map(intent => intent.call)
    const intents = calls.map(({ slot, request }, position): Intent<Q, R> => ({
      step,
      position,
      call: callIdOf({ step, position }),
      slot,
      request,
      state: 'intended',
    }))
    await this.#store.commit(intents)
    return intents.map(intent => intent.call)
  }

  /** Offers every call still open to its slot, as it was recorded; sent again, the offer asks for the outcome. */
  async offer(): Promise<void> {
    for (const { call, slot, request, state } of await this.#store.read())
      if (state === 'intended') this.#send({ t: 'offer', call, slot, request })
  }

  receive(message: Extract<HandoffMessage<Q, R>, { t: 'result' }>): Promise<void> {
    return this.#turns.run('', async () => {
      const intent = (await this.#store.read()).find(known => known.call === message.call)
      if (intent?.state !== 'intended') return
      await this.#store.commit([{ ...intent, state: 'consumed', outcome: message.outcome }])
    })
  }

  async cancel(step: string): Promise<void> {
    await this.#turns.run('', async () => {
      const open = (await this.#store.read()).filter(
        intent => intent.step === step && intent.state === 'intended',
      )
      if (open.length > 0)
        await this.#store.commit(
          open.map((intent): Intent<Q, R> => ({ ...intent, state: 'cancelled' })),
        )
    })
    await this.tellCancelled()
  }

  async tellCancelled(): Promise<void> {
    for (const { call, slot, state } of await this.#store.read())
      if (state === 'cancelled') this.#send({ t: 'cancel', call, slot })
  }

  async fed(step: string): Promise<readonly Fed<R>[] | null> {
    const calls = (await this.#store.read()).filter(intent => intent.step === step)
    if (calls.length === 0 || calls.some(intent => intent.state === 'intended')) return null
    return calls
      .flatMap(({ position, outcome }) => (outcome === undefined ? [] : [{ position, outcome }]))
      .sort((a, b) => a.position - b.position)
  }
}

export type Accepted<R> = Readonly<{
  call: CallId
  state: 'accepted' | 'done' | 'unknown' | 'cancelled'
  outcome?: CallOutcome<R>
}>

export type SlotCallStore<R> = Readonly<{
  get(call: CallId): Promise<Accepted<R> | undefined>
  put(record: Accepted<R>): Promise<void>
  all(): Promise<readonly Accepted<R>[]>
}>

export type Execute<Q, R> = (call: CallId, request: Q, stop: AbortSignal) => Promise<R>

export class SlotCalls<Q, R> {
  readonly #store: SlotCallStore<R>
  readonly #send: (message: HandoffMessage<Q, R>) => void
  readonly #execute: Execute<Q, R>
  readonly #running = new Map<CallId, AbortController>()
  readonly #turns = new Turns()

  constructor(
    store: SlotCallStore<R>,
    send: (message: HandoffMessage<Q, R>) => void,
    execute: Execute<Q, R>,
  ) {
    this.#store = store
    this.#send = send
    this.#execute = execute
  }

  /** What the last holder of the slot accepted and did not finish has no known outcome: it is not run again. */
  async recover(): Promise<void> {
    for (const record of await this.#store.all())
      if (record.state === 'accepted')
        await this.#store.put({ call: record.call, state: 'unknown', outcome: { kind: 'unknown' } })
  }

  receive(message: Exclude<HandoffMessage<Q, R>, { t: 'result' }>): Promise<void> {
    return this.#turns.run(message.call, async () => {
      const known = await this.#store.get(message.call)
      if (message.t === 'cancel') return this.#cancelled(message.call, known)
      if (known === undefined) return this.#accept(message.call, message.request)
      if (known.outcome !== undefined)
        this.#send({ t: 'result', call: known.call, outcome: known.outcome })
    })
  }

  async redeliver(): Promise<void> {
    for (const { call, outcome } of await this.#store.all())
      if (outcome !== undefined) this.#send({ t: 'result', call, outcome })
  }

  async #accept(call: CallId, request: Q): Promise<void> {
    await this.#store.put({ call, state: 'accepted' })
    const stop = new AbortController()
    this.#running.set(call, stop)
    void this.#execute(call, request, stop.signal)
      .then(
        (result): CallOutcome<R> => ({ kind: 'done', result }),
        (): CallOutcome<R> => ({ kind: 'unknown' }),
      )
      .then(outcome => this.#finished(call, outcome))
      .catch(() => undefined)
  }

  #finished(call: CallId, outcome: CallOutcome<R>): Promise<void> {
    return this.#turns.run(call, async () => {
      this.#running.delete(call)
      if ((await this.#store.get(call))?.state !== 'accepted') return
      await this.#store.put({ call, state: outcome.kind, outcome })
      this.#send({ t: 'result', call, outcome })
    })
  }

  /** A cancel for a call never offered is recorded too: the offer that comes after it finds the call closed. */
  async #cancelled(call: CallId, known: Accepted<R> | undefined): Promise<void> {
    if (known !== undefined && known.state !== 'accepted') return
    await this.#store.put({ call, state: 'cancelled' })
    this.#running.get(call)?.abort()
    this.#running.delete(call)
  }
}
