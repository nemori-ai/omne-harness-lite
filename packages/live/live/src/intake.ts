import {
  INTAKE_CARRY,
  intakeEntryProblem,
  type IntakeContent,
  type IntakeDelivery,
  type IntakeEntry,
  type IntakeGive,
  type IntakeGiven,
  type IntakeListing,
  type IntakeSessionPort,
  type IntakeSource,
  type IntakeSourceView,
  type IntakeSourcesReply,
  type IntakeStop,
  type IntakeSwitchReply,
  type Leg,
  type LegRef,
  type LiveIntake,
  type LoginRef,
  type SessionId,
  type TenantId,
} from '@omne-harness/live-contract'
import type { LegWatch } from './registry.ts'

export const INTAKE_START_MS = 10_000
export const INTAKE_INTERVAL_MS = 2_000

/** `startMs`: how long a start may take; `intervalMs`: the least time between two entries of one source. */
export type IntakePolicy = Readonly<{ startMs: number; intervalMs: number }>
export const DEFAULT_INTAKE_POLICY: IntakePolicy = {
  startMs: INTAKE_START_MS,
  intervalMs: INTAKE_INTERVAL_MS,
}

export type IntakeClock = Readonly<{
  now(): number
  after(ms: number, run: () => void): () => void
}>

const SYSTEM_CLOCK: IntakeClock = {
  now: () =>
    /* wall-clock: operation-timing -- The least time between two entries of one source is a monotonic duration. */ performance.now(),
  after(ms, run) {
    const handle = setTimeout(run, ms)
    handle.unref()
    return () => clearTimeout(handle)
  },
}

export type IntakeCaller = Readonly<{ account: string; principal: unknown }>

export type IntakeRunnerOptions = Readonly<{
  read(tenant: TenantId): IntakeListing
  session: IntakeSessionPort
  /** Who gave the offer: the account of the login and its principal in the tenant; undefined when it cannot be told now. */
  caller(tenant: TenantId, login: LoginRef): Promise<IntakeCaller | undefined>
  policy?: IntakePolicy
  clock?: IntakeClock
}>

export type IntakeDrops = Readonly<{
  outOfCall: number
  overRate: number
  stopped: number
  withdrawn: number
  unreadable: number
}>

type Item = {
  readonly source: IntakeSource
  state: 'starting' | 'running' | 'stopped'
  stop?: IntakeStop
  last: number
  sequence: number
  readonly given: Map<string, { readonly sequence: number; accepted: boolean }>
}

type Call = {
  readonly ref: LegRef
  front: string
  readonly login: LoginRef
  readonly chosen: ReadonlySet<string> | null
  readonly switched: Map<string, boolean>
  phase: 'waiting' | 'open' | 'ended'
  readonly items: Map<string, Item>
}

const CONFLICT = 'two different sources have this name, so neither starts'
const stateOf = (item: Item): Item['state'] => item.state
const phaseOf = (call: Call): Call['phase'] => call.phase
const UNAVAILABLE = { kind: 'unavailable' } as const
const ACCEPTED = { kind: 'accepted' } as const
const NO_CALL = {
  kind: 'refused',
  why: 'no-call',
  detail: 'this session has no call open that the caller is in',
} as const
const SOURCE_OFF = {
  kind: 'refused',
  why: 'source-off',
  detail: 'this source is not on in the call',
} as const
const NOT_TAKEN = 'the session did not take the entry'
const NOT_FOUND = { kind: 'not-found' } as const
const sessionOf = (tenant: TenantId, session: SessionId) => JSON.stringify([tenant, session])
const said = (error: unknown) => (error instanceof Error ? error.message : String(error))

const referenceOf = ({ storage, key, mediaType, bytes, digest }: IntakeContent): IntakeContent => ({
  storage,
  key,
  mediaType,
  bytes,
  digest,
})

/** Stops a source and keeps what its stop throws to itself. */
async function halt(stop: IntakeStop | undefined): Promise<void> {
  try {
    await stop?.()
  } catch {
    // A stop that fails has nothing more to stop.
  }
}

/** The input sources of the calls of this process: started when a call connects, stopped when it ends. */
export class IntakeRunner implements LiveIntake, LegWatch {
  readonly #options: IntakeRunnerOptions
  readonly #policy: IntakePolicy
  readonly #clock: IntakeClock
  readonly #calls = new Map<string, Call>()
  readonly #latest = new Map<string, string>()
  readonly #drops = { outOfCall: 0, overRate: 0, stopped: 0, withdrawn: 0, unreadable: 0 }

  constructor(options: IntakeRunnerOptions) {
    this.#options = options
    this.#policy = options.policy ?? DEFAULT_INTAKE_POLICY
    this.#clock = options.clock ?? SYSTEM_CLOCK
  }

  drops(): IntakeDrops {
    return { ...this.#drops }
  }

  offered(leg: LegRef, login: LoginRef, sources: readonly string[] | undefined): void {
    this.#calls.set(leg.leg, {
      ref: leg,
      front: leg.leg,
      login,
      chosen: sources === undefined ? null : new Set(sources),
      switched: new Map(),
      phase: 'waiting',
      items: new Map(),
    })
    this.#latest.set(sessionOf(leg.tenant, leg.session), leg.leg)
  }

  changed(leg: Leg): void {
    const call = this.#calls.get(leg.ref.leg)
    if (call === undefined || call.phase === 'ended') return
    call.front = leg.front
    if (leg.phase.state === 'ended') this.#end(call)
    else if (leg.phase.state === 'connected' && call.phase === 'waiting') void this.#open(call)
  }

  async sources(
    input: Readonly<{ tenant: TenantId; session: SessionId }>,
  ): Promise<IntakeSourcesReply> {
    const listing = this.#read(input.tenant)
    if (listing.kind !== 'read') return UNAVAILABLE
    const id = this.#latest.get(sessionOf(input.tenant, input.session))
    const call = id === undefined ? undefined : this.#calls.get(id)
    const live = call?.phase === 'ended' ? undefined : call
    const views: IntakeSourceView[] = [...listing.items].map(([key, source]) =>
      this.#view(live, key, source),
    )
    for (const source of listing.conflicts) views.push({ source, conflict: true })
    views.sort((a, b) => (a.source < b.source ? -1 : a.source > b.source ? 1 : 0))
    return { kind: 'sources', sources: views }
  }

  async switch(
    input: Readonly<{ tenant: TenantId; leg: LegRef; source: string; on: boolean }>,
  ): Promise<IntakeSwitchReply> {
    const call = this.#callOf(input.tenant, input.leg)
    if (call === undefined) return NOT_FOUND
    const listing = this.#read(input.tenant)
    if (listing.kind !== 'read') return UNAVAILABLE
    const source = listing.items.get(input.source)
    if (source === undefined) return NOT_FOUND
    call.switched.set(input.source, input.on)
    if (call.phase === 'open') this.#turn(call, input.source, source, input.on)
    return { kind: 'source', view: this.#view(call, input.source, source) }
  }

  #callOf(tenant: TenantId, leg: LegRef): Call | undefined {
    const call = this.#calls.get(leg.leg)
    const ref = call?.ref
    const same = ref?.tenant === tenant && ref.session === leg.session
    return same && call?.phase !== 'ended' ? call : undefined
  }

  #turn(call: Call, key: string, source: IntakeSource, on: boolean): void {
    const item = call.items.get(key)
    const running = item !== undefined && item.state !== 'stopped'
    if (on && !running) void this.#start(call, key, source)
    if (!on && item !== undefined) this.#halt(item)
  }

  /** Stops every source of every call: the process lets its legs go. */
  dispose(): void {
    for (const call of this.#calls.values()) this.#end(call)
  }

  #read(tenant: TenantId): IntakeListing {
    try {
      return this.#options.read(tenant)
    } catch {
      return UNAVAILABLE
    }
  }

  #chosen(call: Call, key: string, source: IntakeSource): boolean {
    return call.switched.get(key) ?? (call.chosen === null ? source.enabled : call.chosen.has(key))
  }

  #view(call: Call | undefined, key: string, source: IntakeSource): IntakeSourceView {
    const item = call?.phase === 'open' ? call.items.get(key) : undefined
    const on =
      call === undefined
        ? source.enabled
        : call.phase === 'open'
          ? item !== undefined && item.state !== 'stopped'
          : this.#chosen(call, key, source)
    return { source: key, label: source.label, default: source.enabled, on }
  }

  async #open(call: Call): Promise<void> {
    call.phase = 'open'
    const listing = this.#read(call.ref.tenant)
    if (listing.kind !== 'read') return
    for (const [key, source] of listing.items)
      if (this.#chosen(call, key, source)) void this.#start(call, key, source)
    for (const source of listing.conflicts)
      void this.#options.session
        .stopped({ leg: call.ref, source, reason: CONFLICT })
        .catch(() => 'unknown')
  }

  #end(call: Call): void {
    call.phase = 'ended'
    for (const item of call.items.values()) this.#halt(item)
    this.#calls.delete(call.ref.leg)
    const session = sessionOf(call.ref.tenant, call.ref.session)
    if (this.#latest.get(session) === call.ref.leg) this.#latest.delete(session)
  }

  #halt(item: Item): void {
    if (item.state === 'stopped') return
    item.state = 'stopped'
    void halt(item.stop)
  }

  #fail(call: Call, key: string, item: Item, reason: string): void {
    if (item.state === 'stopped') return
    this.#halt(item)
    if (call.phase !== 'open') return
    void this.#options.session
      .stopped({ leg: call.ref, source: key, reason })
      .catch(() => 'unknown')
  }

  async #start(call: Call, key: string, source: IntakeSource): Promise<void> {
    const prior = call.items.get(key)
    const item: Item = {
      source,
      state: 'starting',
      last: prior?.last ?? -Infinity,
      sequence: prior?.sequence ?? 0,
      given: prior?.given ?? new Map(),
    }
    call.items.set(key, item)
    const { tenant, session } = call.ref
    const caller = await this.#options.caller(tenant, call.login).catch(() => undefined)
    if (caller === undefined) {
      this.#fail(call, key, item, 'the member who pressed call cannot be told now')
      return
    }
    if (stateOf(item) !== 'starting') return
    const emit = (entry: IntakeEntry) => this.#emit(call, key, item, entry)
    const fail = (reason: string) => this.#fail(call, key, item, `it stopped itself: ${reason}`)
    const { account: member, principal } = caller
    const host = { tenant, session, member, principal, emit, fail }
    const outcome = await this.#within(() => source.start(host))
    if (outcome.kind === 'late') {
      void outcome.started.then(stop =>
        halt(typeof stop === 'function' ? (stop as IntakeStop) : undefined),
      )
      this.#fail(call, key, item, `it did not start within ${String(this.#policy.startMs)} ms`)
      return
    }
    if (outcome.kind === 'threw') {
      this.#fail(call, key, item, `its start failed: ${said(outcome.error)}`)
      return
    }
    if (typeof outcome.stop !== 'function') {
      this.#fail(call, key, item, 'its start gave no way to stop it')
      return
    }
    if (stateOf(item) === 'stopped') {
      void halt(outcome.stop as IntakeStop)
      return
    }
    item.stop = outcome.stop as IntakeStop
    item.state = 'running'
  }

  #within(start: () => unknown) {
    type Outcome =
      | Readonly<{ kind: 'started'; stop: unknown }>
      | Readonly<{ kind: 'threw'; error: unknown }>
      | Readonly<{ kind: 'late'; started: Promise<unknown> }>
    const started = Promise.resolve().then(start)
    return new Promise<Outcome>(resolve => {
      const cancel = this.#clock.after(this.#policy.startMs, () =>
        resolve({ kind: 'late', started: started.catch(() => undefined) }),
      )
      started.then(
        stop => {
          cancel()
          resolve({ kind: 'started', stop })
        },
        (error: unknown) => {
          cancel()
          resolve({ kind: 'threw', error })
        },
      )
    })
  }

  #emit(call: Call, key: string, item: Item, entry: IntakeEntry): void {
    if (call.phase !== 'open') {
      this.#drops.outOfCall += 1
      return
    }
    if (item.state === 'stopped') {
      this.#drops.stopped += 1
      return
    }
    const listing = this.#read(call.ref.tenant)
    if (listing.kind !== 'read') {
      this.#drops.unreadable += 1
      return
    }
    if (listing.items.get(key) !== item.source) {
      this.#drops.withdrawn += 1
      this.#halt(item)
      return
    }
    const problem = intakeEntryProblem(entry)
    if (problem !== null) {
      this.#fail(call, key, item, `it gave no entry: ${problem}`)
      return
    }
    const now = this.#clock.now()
    if (now - item.last < this.#policy.intervalMs) {
      this.#drops.overRate += 1
      return
    }
    void this.#deliver(call, key, item, this.#nextSequenceAt(item, now), entry)
  }

  #nextSequenceAt(item: Item, now: number): number {
    item.last = now
    item.sequence += 1
    return item.sequence
  }

  #deliver(
    call: Call,
    key: string,
    item: Item,
    sequence: number,
    entry: IntakeEntry,
  ): Promise<IntakeDelivery> {
    const { text, contents = [], wake, quiet } = entry
    const given = {
      leg: call.ref,
      source: key,
      sequence,
      carry: item.source.carry ?? INTAKE_CARRY,
      entry: {
        text,
        ...(contents.length === 0 ? {} : { contents: contents.map(referenceOf) }),
        ...(wake === undefined ? {} : { wake }),
        ...(quiet === undefined ? {} : { quiet }),
      },
    }
    return this.#options.session
      .entry({ ...given, front: call.front })
      .catch(() => 'unknown' as const)
  }

  async give(input: IntakeGive): Promise<IntakeGiven> {
    const call = await this.#openCallOf(input)
    if ('kind' in call) return call
    const item = this.#runningItem(call, input.source)
    if ('kind' in item) return item
    const problem = intakeEntryProblem(input.entry)
    if (problem !== null) return { kind: 'refused', why: 'invalid', detail: problem }
    return this.#take(call, item, input.source, input.request, input.entry as IntakeEntry)
  }

  async #openCallOf(input: IntakeGive): Promise<Call | IntakeGiven> {
    const id = this.#latest.get(sessionOf(input.tenant, input.session))
    const call = id === undefined ? undefined : this.#calls.get(id)
    if (call === undefined || call.phase !== 'open') return NO_CALL
    const caller = await this.#options.caller(input.tenant, call.login).catch(() => undefined)
    if (caller === undefined) return UNAVAILABLE
    return caller.account === input.member && phaseOf(call) === 'open' ? call : NO_CALL
  }

  #runningItem(call: Call, key: string): Item | IntakeGiven {
    const listing = this.#read(call.ref.tenant)
    if (listing.kind !== 'read') return UNAVAILABLE
    const item = call.items.get(key)
    if (item === undefined || item.state === 'stopped') return SOURCE_OFF
    if (listing.items.get(key) === item.source) return item
    this.#halt(item)
    return SOURCE_OFF
  }

  async #take(
    call: Call,
    item: Item,
    key: string,
    request: string,
    entry: IntakeEntry,
  ): Promise<IntakeGiven> {
    const known = item.given.get(request)
    if (known?.accepted === true) return ACCEPTED
    const now = this.#clock.now()
    const wait = this.#policy.intervalMs - (now - item.last)
    if (known === undefined && wait > 0) return { kind: 'too-fast', waitMs: Math.ceil(wait) }
    const mark = known ?? { sequence: this.#nextSequenceAt(item, now), accepted: false }
    item.given.set(request, mark)
    const delivery = await this.#deliver(call, key, item, mark.sequence, entry)
    if (delivery === 'unknown') return { kind: 'unknown' }
    if (delivery === 'refused') return { kind: 'refused', why: 'invalid', detail: NOT_TAKEN }
    mark.accepted = true
    return ACCEPTED
  }
}
