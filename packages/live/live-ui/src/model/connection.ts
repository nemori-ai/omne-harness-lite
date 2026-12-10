import type { LegEndBody, LiveProtocol } from '@omne-harness/live-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  IDLE,
  step,
  type DeviceEffect,
  type DeviceEvent,
  type DeviceState,
  type Notice,
  type OfferReply,
  type PrepareFailure,
} from './device.ts'
import type { Levels } from './level.ts'

/** Grace without the server before hanging up alone; making an offer; gathering its candidates; asking again. */
export const CALL_GRACE_MS = 10_000
export const OFFER_TIMEOUT_MS = 10_000
export const ICE_GATHER_MS = 5_000
export const RETRY_MS = 1_000

export type LiveClient = Pick<ClientOf<LiveProtocol>, 'offer' | 'recognize' | 'leave' | 'observe'>

export type MicTrack = { enabled: boolean; readonly readyState: string; stop(): void }
export type MicStream = { getTracks(): readonly MicTrack[] }
export type PeerTrackEvent = Readonly<{ track: unknown; streams: readonly unknown[] }>
export type Peer = {
  readonly iceGatheringState: string
  readonly connectionState: string
  readonly localDescription: Readonly<{ sdp: string }> | null
  addTrack(track: MicTrack, stream: MicStream): unknown
  createDataChannel(label: string): unknown
  createOffer(): Promise<Readonly<{ type: string; sdp?: string }>>
  setLocalDescription(description: Readonly<{ type: string; sdp?: string }>): Promise<void>
  setRemoteDescription(description: Readonly<{ type: 'answer'; sdp: string }>): Promise<void>
  addEventListener(type: string, listener: (event: never) => void): void
  close(): void
}

export type Meter = Readonly<{ level(): number; close(): void }>

/** What the device takes from the browser: the microphone, a connection, a place to hear the other end, meters. */
export type CallBrowser = Readonly<{
  microphone(): Promise<MicStream>
  peer(): Peer
  hear(event: PeerTrackEvent): () => void
  meter?(stream: unknown): Meter | null
}>

export type DeviceClock = Readonly<{
  now(): number
  after(ms: number, run: () => void): () => void
}>

export type CallDeviceOptions = Readonly<{
  client: LiveClient
  browser: CallBrowser
  clock: DeviceClock
  tenant: TenantId
  session: string
  graceMs: number
  request(): string
}>

export type DeviceView = Readonly<{
  state: DeviceState
  notice: Notice | null
  muted: boolean
  legTaken: boolean
}>

type Attempt = {
  readonly request: string
  readonly sources: readonly string[] | undefined
  local: Meter | null
  remote: Meter | null
  done: boolean
  mic: MicStream | null
  peer: Peer | null
  hearing: (() => void) | null
  watch: AbortController | null
  grace: (() => void) | null
  retry: (() => void) | null
}

const DENIED_NAMES = new Set(['NotAllowedError', 'SecurityError', 'PermissionDeniedError'])

function micFailure(error: unknown): PrepareFailure {
  const name = (error as { name?: unknown } | null)?.name
  return {
    kind: typeof name === 'string' && DENIED_NAMES.has(name) ? 'mic-denied' : 'no-microphone',
  }
}

function stopTracks(stream: MicStream | null): void {
  for (const track of stream?.getTracks() ?? []) track.stop()
}

type OfferAnswer = Awaited<ReturnType<LiveClient['offer']>>
type RecognizeAnswer = Awaited<ReturnType<LiveClient['recognize']>>

export function replyOf(answer: OfferAnswer | RecognizeAnswer): OfferReply {
  switch (answer.outcome) {
    case 'succeeded':
      return answer.body.state === 'ended'
        ? { kind: 'ended', reason: answer.body.reason }
        : { kind: 'leg', leg: answer.body.leg }
    case 'conflict':
      return { kind: 'refused', notice: { kind: 'conflict', reason: answer.body.reason } }
    case 'denied':
      return { kind: 'refused', notice: { kind: 'denied' } }
    case 'unknown':
    case 'uncertain':
      return { kind: 'unknown' }
    default:
      return { kind: 'refused', notice: { kind: 'unavailable' } }
  }
}

/** The device side of one session's calls: it runs what the table says, and nothing else touches the microphone. */
export class CallDevice {
  readonly #options: CallDeviceOptions
  readonly #listeners = new Set<() => void>()
  #view: DeviceView = { state: IDLE, notice: null, muted: false, legTaken: false }
  #attempt: Attempt | null = null
  #sources: readonly string[] | undefined = undefined

  constructor(options: CallDeviceOptions) {
    this.#options = options
  }

  read = (): DeviceView => this.#view

  session = (): string => this.#options.session

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  press(sources?: readonly string[]): void {
    if (this.#view.state.phase === 'idle') this.#set({ notice: null })
    this.#sources = sources
    this.#dispatch({ kind: 'press-call', request: this.#options.request() })
  }

  levels(): Levels {
    const attempt = this.#view.state.phase === 'in-call' ? this.#attempt : null
    return {
      remote: attempt?.remote?.level() ?? null,
      local: attempt?.local?.level() ?? null,
    }
  }

  leg(): string | null {
    const { state } = this.#view
    return state.phase === 'awaiting' || state.phase === 'in-call' ? state.leg : null
  }

  hangUp(): void {
    this.#dispatch({ kind: 'hang-up' })
  }

  /** Mutes on this device only: the track goes silent, no command goes anywhere. */
  mute(muted: boolean): void {
    if (this.#view.state.phase !== 'in-call') return
    for (const track of this.#attempt?.mic?.getTracks() ?? []) track.enabled = !muted
    this.#set({ muted })
  }

  dispose(): void {
    this.hangUp()
    this.#listeners.clear()
  }

  #set(change: Partial<DeviceView>): void {
    this.#view = { ...this.#view, ...change }
    for (const listener of this.#listeners) listener()
  }

  #current(attempt: Attempt): boolean {
    return this.#attempt === attempt && !attempt.done
  }

  #dispatch(event: DeviceEvent): void {
    const next = step(this.#view.state, event)
    if (next.kind === 'unreachable') return
    if (event.kind === 'press-call' && next.kind === 'execute')
      this.#attempt = fresh(event.request, this.#sources)
    this.#set({
      state: next.state,
      ...(next.state.phase === 'in-call' ? {} : { muted: false }),
      ...(next.state.phase === 'idle' || event.kind === 'press-call' ? { legTaken: false } : {}),
    })
    const attempt = this.#attempt
    if (attempt === null) return
    for (const effect of next.effects) this.#run(attempt, effect)
  }

  #run(attempt: Attempt, effect: DeviceEffect): void {
    switch (effect.kind) {
      case 'prepare':
        void this.#prepare(attempt)
        return
      case 'give-offer':
        void this.#give(attempt, effect.offer)
        return
      case 'recognize':
        this.#unseen(attempt)
        attempt.retry = this.#options.clock.after(RETRY_MS, () => void this.#recognize(attempt))
        return
      case 'observe':
        void this.#observe(attempt, effect.leg)
        return
      case 'apply-answer':
        void this.#apply(attempt, effect.answer)
        return
      case 'close':
        this.#close(attempt)
        return
      case 'stop-mic':
        stopTracks(attempt.mic)
        return
      case 'leave':
        this.#leave(effect.leg)
        return
      case 'say':
        this.#set({ notice: effect.notice })
        return
    }
  }

  #close(attempt: Attempt): void {
    attempt.done = true
    attempt.peer?.close()
    attempt.hearing?.()
    attempt.local?.close()
    attempt.remote?.close()
    attempt.local = attempt.remote = null
    attempt.watch?.abort()
    attempt.grace?.()
    attempt.retry?.()
    attempt.hearing = attempt.grace = attempt.retry = null
  }

  #leave(leg: string): void {
    const { client, tenant, session } = this.#options
    void client.leave({ tenant, session, leg }).catch(() => undefined)
  }

  async #prepare(attempt: Attempt): Promise<void> {
    const mic = await this.#microphone(attempt)
    if (mic === null) return
    const offer = await offerWithin(this.#peerFor(attempt, mic), this.#options.clock)
    if (!this.#current(attempt)) return
    this.#dispatch(
      offer === null
        ? { kind: 'not-prepared', failure: { kind: 'offer-timeout' } }
        : { kind: 'prepared', offer },
    )
  }

  async #microphone(attempt: Attempt): Promise<MicStream | null> {
    let mic: MicStream
    try {
      mic = await this.#options.browser.microphone()
    } catch (error) {
      if (this.#current(attempt))
        this.#dispatch({ kind: 'not-prepared', failure: micFailure(error) })
      return null
    }
    attempt.mic = mic
    if (this.#current(attempt)) return mic
    stopTracks(mic)
    return null
  }

  #peerFor(attempt: Attempt, mic: MicStream): Peer {
    const { browser } = this.#options
    attempt.local = browser.meter?.(mic) ?? null
    const peer = browser.peer()
    attempt.peer = peer
    peer.addEventListener('track', (event: PeerTrackEvent) => {
      if (!this.#current(attempt)) return
      attempt.hearing = browser.hear(event)
      attempt.remote?.close()
      attempt.remote = browser.meter?.(event.streams[0] ?? event.track) ?? null
    })
    peer.addEventListener('connectionstatechange', () => {
      if (peer.connectionState === 'failed' && this.#current(attempt))
        this.#dispatch({ kind: 'media-lost' })
    })
    for (const track of mic.getTracks()) peer.addTrack(track, mic)
    peer.createDataChannel('oai-events')
    return peer
  }

  async #give(attempt: Attempt, offer: string): Promise<void> {
    const { client, tenant, session } = this.#options
    const sources = attempt.sources === undefined ? {} : { sources: [...attempt.sources] }
    const answer = await client
      .offer({ tenant, session, request: attempt.request, offer, ...sources })
      .catch(() => ({ outcome: 'uncertain' }) as const)
    this.#replied(attempt, replyOf(answer))
  }

  async #recognize(attempt: Attempt): Promise<void> {
    attempt.retry = null
    if (!this.#current(attempt)) return
    const { client, tenant, session } = this.#options
    const answer = await client
      .recognize({ tenant, session, request: attempt.request })
      .catch(() => ({ outcome: 'uncertain' }) as const)
    this.#replied(attempt, answer.outcome === 'not-found' ? NOT_GIVEN : replyOf(answer))
  }

  #replied(attempt: Attempt, reply: OfferReply): void {
    if (!this.#current(attempt)) {
      if (reply.kind === 'leg') this.#leave(reply.leg)
      return
    }
    if (reply.kind !== 'unknown') this.#seen(attempt)
    this.#dispatch({ kind: 'offer-reply', reply })
  }

  async #observe(attempt: Attempt, leg: string): Promise<void> {
    const { clock } = this.#options
    while (this.#current(attempt)) {
      if ((await this.#follow(attempt, leg)) === 'done') return
      this.#unseen(attempt)
      await new Promise<void>(resolve => {
        attempt.retry = clock.after(RETRY_MS, resolve)
      })
      attempt.retry = null
    }
  }

  async #follow(attempt: Attempt, leg: string): Promise<'done' | 'again'> {
    const { client, tenant, session } = this.#options
    const watch = new AbortController()
    attempt.watch = watch
    const frames = client.observe.leg({ tenant, session, leg }, { signal: watch.signal })
    try {
      for (;;) {
        const next = await frames.next()
        if (!this.#current(attempt)) return 'done'
        if (next.done === true) return this.#watchEnded(next.value)
        this.#seen(attempt)
        this.#saw(next.value)
      }
    } catch {
      return this.#current(attempt) ? 'again' : 'done'
    }
  }

  #watchEnded(end: Extract<WatchStep, { done: true }>['value']): 'done' | 'again' {
    if (end.kind === 'ended' && end.reason === 'ended') return 'done'
    if (end.kind !== 'refused' || end.outcome !== 'invalid') return 'again'
    this.#dispatch({ kind: 'ended', reason: LOST })
    return 'done'
  }

  #saw(frame: Exclude<WatchStep, { done: true }>['value']): void {
    if (frame.kind === 'answer')
      this.#dispatch({ kind: 'connected', answer: frame.answer, at: this.#options.clock.now() })
    else if (frame.view.state === 'ended')
      this.#dispatch({ kind: 'ended', reason: frame.view.reason })
    else if (frame.view.state !== 'ready') this.#set({ legTaken: true })
  }

  async #apply(attempt: Attempt, answer: string): Promise<void> {
    try {
      await attempt.peer?.setRemoteDescription({ type: 'answer', sdp: answer })
    } catch {
      if (this.#current(attempt)) this.#dispatch({ kind: 'media-lost' })
    }
  }

  #seen(attempt: Attempt): void {
    attempt.grace?.()
    attempt.grace = null
  }

  /** The server did not answer: the grace starts once, and hangs up when it runs out. */
  #unseen(attempt: Attempt): void {
    if (attempt.grace !== null || !this.#current(attempt)) return
    attempt.grace = this.#options.clock.after(this.#options.graceMs, () => {
      attempt.grace = null
      if (this.#current(attempt)) this.#dispatch({ kind: 'unreachable' })
    })
  }
}

const LOST: LegEndBody = { kind: 'runtime-lost' }
const NOT_GIVEN: OfferReply = { kind: 'refused', notice: { kind: 'unavailable' } }

const fresh = (request: string, sources: readonly string[] | undefined): Attempt => ({
  request,
  sources,
  local: null,
  remote: null,
  done: false,
  mic: null,
  peer: null,
  hearing: null,
  watch: null,
  grace: null,
  retry: null,
})

/** Makes the offer and waits until its candidates are gathered, or until ICE_GATHER_MS, as the probe did. */
type WatchStep = Awaited<ReturnType<ReturnType<LiveClient['observe']['leg']>['next']>>

const offerWithin = (peer: Peer, clock: DeviceClock) =>
  new Promise<string | null>(resolve => {
    const cancel = clock.after(OFFER_TIMEOUT_MS, () => resolve(null))
    void madeOffer(peer, clock).then(
      made => (cancel(), resolve(made)),
      () => (cancel(), resolve(null)),
    )
  })

async function madeOffer(peer: Peer, clock: DeviceClock): Promise<string | null> {
  const offer = await peer.createOffer()
  await peer.setLocalDescription(offer)
  if (peer.iceGatheringState !== 'complete')
    await new Promise<void>(resolve => {
      const cancel = clock.after(ICE_GATHER_MS, resolve)
      peer.addEventListener('icegatheringstatechange', () => {
        if (peer.iceGatheringState !== 'complete') return
        cancel()
        resolve()
      })
    })
  return peer.localDescription?.sdp ?? null
}
