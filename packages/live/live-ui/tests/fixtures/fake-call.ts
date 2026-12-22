import { readTenantText } from '@omne-harness/public-contract'
import {
  CallDevice,
  type CallBrowser,
  type DeviceClock,
  type LiveClient,
  type MicStream,
  type MicTrack,
  type Peer,
  type PeerTrackEvent,
} from '../../src/model/connection.ts'
import type { Source, SourceClient } from '../../src/model/sources.ts'

export const TENANT_TEXT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
export const SESSION = 'a'.repeat(64)
export const GRACE = 10_000

export class ManualClock implements DeviceClock {
  at = 0
  readonly #timers = new Set<{ due: number; run: () => void }>()
  now = (): number => this.at
  after = (ms: number, run: () => void): (() => void) => {
    const timer = { due: this.at + ms, run }
    this.#timers.add(timer)
    return () => void this.#timers.delete(timer)
  }
  /** Moves the clock and runs every timer that came due, in order of due time. */
  async advance(ms: number): Promise<void> {
    const until = this.at + ms
    for (;;) {
      const due = [...this.#timers].filter(t => t.due <= until).sort((a, b) => a.due - b.due)[0]
      if (due === undefined) break
      this.#timers.delete(due)
      this.at = due.due
      due.run()
      await flush()
    }
    this.at = until
    await flush()
  }
}

export async function flush(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

export function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((yes, no) => ((resolve = yes), (reject = no)))
  return { promise, resolve, reject }
}

export class FakeTrack implements MicTrack {
  enabled = true
  readyState = 'live'
  stop(): void {
    this.readyState = 'ended'
  }
}

export class FakePeer implements Peer {
  connectionState = 'new'
  localDescription: { sdp: string } | null = null
  readonly #listeners = new Map<string, ((event: never) => void)[]>()
  constructor(
    readonly log: string[],
    readonly hangs: () => boolean = () => false,
  ) {}
  createDataChannel(label: string): void {
    this.log.push(`data-channel ${label}`)
  }
  async createOffer() {
    this.log.push('create-offer')
    if (this.hangs()) await new Promise<never>(() => undefined)
    return { type: 'offer', sdp: 'v=0 offer' }
  }
  async setLocalDescription(description: { sdp?: string }) {
    this.log.push('set-local')
    this.localDescription = { sdp: description.sdp ?? '' }
  }
  async setRemoteDescription(description: { sdp: string }) {
    this.log.push(`set-remote ${description.sdp}`)
  }
  addEventListener(type: string, listener: (event: never) => void): void {
    this.#listeners.set(type, [...(this.#listeners.get(type) ?? []), listener])
  }
  close(): void {
    this.log.push('close')
    this.connectionState = 'closed'
  }
  fire(type: string, event: unknown = {}): void {
    for (const listener of this.#listeners.get(type) ?? []) listener(event as never)
  }
  connected(): void {
    this.connectionState = 'connected'
    this.fire('connectionstatechange')
  }
  fail(): void {
    this.connectionState = 'failed'
    this.fire('connectionstatechange')
  }
}

type Frame =
  | Readonly<{ kind: 'answer'; answer: string }>
  | Readonly<{ kind: 'changed'; view: unknown }>
type End = Readonly<{ kind: string; reason?: string; outcome?: string }>

/** One watch of a leg the test drives: it pushes frames and ends it. */
export class FakeWatch {
  readonly #queue: ({ frame: Frame } | { end: End })[] = []
  #wake: (() => void) | null = null
  constructor(
    readonly open: unknown,
    readonly signal: AbortSignal,
  ) {
    signal.addEventListener('abort', () => this.end({ kind: 'aborted' }))
  }
  frame(frame: Frame): void {
    this.#queue.push({ frame })
    this.#wake?.()
  }
  end(end: End): void {
    this.#queue.push({ end })
    this.#wake?.()
  }
  async *frames(): AsyncGenerator<Frame, End> {
    for (;;) {
      while (this.#queue.length === 0) await new Promise<void>(resolve => (this.#wake = resolve))
      const item = this.#queue.shift()!
      if ('end' in item) return item.end
      yield item.frame
    }
  }
}

type Answer = { outcome: string; body?: unknown }
type Pending = Readonly<{ operation: string; body: unknown; answer(value: Answer): void }>

/** The browser and the client of live/v1 as doubles, with one log of what the device did, in order. */
export function fakeCall(
  options: {
    mic?: 'ok' | 'denied' | 'none' | 'held'
    offerHangs?: boolean
    metered?: boolean
    /** The input sources the server lists; left out, the server is of a revision that has none. */
    sources?: readonly Source[]
    /** Another round runs in the session when the microphone opens. */
    busy?: boolean
  } = {},
) {
  const levels: { local: number; remote: number } = { local: 0, remote: 0 }
  const log: string[] = []
  const tracks: FakeTrack[] = []
  const peers: FakePeer[] = []
  const calls: Pending[] = []
  const watches: FakeWatch[] = []
  const state = { mic: options.mic ?? 'ok', busy: options.busy ?? false }
  const breaks: (() => void)[] = []
  const sounds: (() => void)[] = []
  const held: ReturnType<typeof deferred<MicStream>>[] = []
  const browser: CallBrowser = {
    microphone() {
      log.push('microphone')
      if (state.mic === 'denied')
        return Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }))
      if (state.mic === 'none')
        return Promise.reject(Object.assign(new Error('no'), { name: 'NotFoundError' }))
      const track = new FakeTrack()
      tracks.push(track)
      const stream: MicStream = { getTracks: () => [track] }
      if (state.mic === 'held') {
        const wait = deferred<MicStream>()
        held.push(wait)
        return wait.promise.then(() => stream)
      }
      return Promise.resolve(stream)
    },
    peer() {
      log.push('peer')
      const peer = new FakePeer(log, () => options.offerHangs === true)
      peers.push(peer)
      return peer
    },
    line(_peer, broke) {
      log.push('line')
      breaks.push(broke)
      return {
        keep: () => void log.push('keep-voice'),
        release: () => void log.push('release-voice'),
        close: () => void log.push('close-line'),
      }
    },
    hear(_event: PeerTrackEvent, heard, broke) {
      sounds.push(heard)
      breaks.push(broke)
      log.push('hear')
      return () => log.push('unhear')
    },
    ...(options.metered === true
      ? {
          meter(stream: unknown) {
            const side = tracks.some(track =>
              (stream as Partial<MicStream>).getTracks?.().includes(track),
            )
              ? 'local'
              : 'remote'
            log.push(`meter ${side}`)
            return { level: () => levels[side], close: () => log.push(`unmeter ${side}`) }
          },
        }
      : {}),
  }
  const operation = (name: string) => (body: unknown) =>
    new Promise<Answer>(answer => {
      log.push(`call ${name}`)
      calls.push({ operation: name, body, answer })
    })
  const client = {
    offer: operation('offer'),
    recognize: operation('recognize'),
    leave: operation('leave'),
    sources: async () =>
      options.sources === undefined
        ? { outcome: 'unavailable' }
        : { outcome: 'succeeded', body: { sources: options.sources } },
    switch: operation('switch'),
    observe: {
      leg(open: unknown, { signal }: { signal: AbortSignal }) {
        log.push('observe')
        const watch = new FakeWatch(open, signal)
        watches.push(watch)
        return watch.frames()
      },
    },
  } as unknown as LiveClient & SourceClient
  const clock = new ManualClock()
  let requests = 0
  const tenant = readTenantText(TENANT_TEXT)
  if (tenant === undefined) throw new Error('no tenant')
  const device = new CallDevice({
    client,
    browser,
    clock,
    tenant,
    session: SESSION,
    graceMs: GRACE,
    request: () => `press-${String((requests += 1))}`,
    busy: () => state.busy,
  })
  const liveTracks = () => tracks.filter(track => track.readyState === 'live')
  const last = (name: string) => calls.filter(call => call.operation === name).at(-1)
  /** The track of the other end comes, and the first sound on it. */
  const soundsBack = () => {
    peers.at(-1)?.fire('track', { track: {}, streams: [] })
    sounds.at(-1)?.()
  }
  return {
    log,
    levels,
    tracks,
    liveTracks,
    peers,
    calls,
    watches,
    state,
    held,
    clock,
    device,
    last,
    browser,
    breaks,
    sounds,
    soundsBack,
    client,
  }
}
