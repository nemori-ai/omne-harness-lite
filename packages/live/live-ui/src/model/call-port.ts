import type { ClientPortMethod } from '@omne-harness/shell-contract'
import type { Levels } from './level.ts'
import { heard, NO_SPANS, type SpeechSpan, type Spans } from './speech.ts'

/** How often the port reads the two sides' levels unless the assembly says, and the slowest it may say. */
export const SPEECH_EVERY_MS = 40
export const SPEECH_EVERY_CEILING_MS = 50

export type CallFacts =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'in-call'; session: string; since: number; spans: readonly SpeechSpan[] }>

/** What a plugin that names `call` in needs is handed: facts of this device, read-only. */
export type CallPort = Readonly<{
  read(): CallFacts
  now(): number
  subscribe(listener: () => void): () => void
}>

const NOTHING = { kind: 'object', fields: {} } as const

export const CALL_METHODS: Readonly<Record<string, ClientPortMethod>> = {
  read: {
    takes: NOTHING,
    answers:
      '{ kind: "idle" }, or { kind: "in-call", session, since, spans }; a span is { side: "person" | "agent", from, to }, newest first, to null while it is still going',
  },
  now: {
    takes: NOTHING,
    answers: 'this page monotonic clock, the one since and the spans are on',
  },
  subscribe: {
    takes: {
      kind: 'object',
      fields: {
        listener: { shape: { kind: 'function', takes: [], gives: { kind: 'null' } } },
      },
    },
    answers: 'how to stop; the listener is called back when what read() answers changes',
  },
}

export type WatchedCall = Readonly<{
  session: string
  /** Nothing while this device is not in a call. */
  inCallSince: () => number | null
  levels: () => Levels
}>

export type CallPortDeps = Readonly<{
  watched: () => WatchedCall | undefined
  now: () => number
  everyMs: number
  every: (ms: number, tick: () => void) => () => void
}>

type Held = Readonly<{ session: string; since: number; spans: Spans }>

function sampled(held: Held | null, call: WatchedCall | undefined, now: number): Held | null {
  const since = call?.inCallSince() ?? null
  if (call === undefined || since === null) return null
  const same = held !== null && held.session === call.session && held.since === since
  const base: Held = same ? held : { session: call.session, since, spans: NO_SPANS }
  return { ...base, spans: heard(base.spans, call.levels(), now) }
}

const reads = (a: Held | null, b: Held | null): boolean =>
  a?.session === b?.session && a?.since === b?.since && a?.spans.spans === b?.spans.spans

/** The port and its life: it reads the levels from the first time it is handed out until it is shut. */
export function callPort(deps: CallPortDeps): Readonly<{ hand(): CallPort; shut(): void }> {
  if (!(deps.everyMs > 0 && deps.everyMs <= SPEECH_EVERY_CEILING_MS))
    throw new RangeError(
      `the levels are read every ${deps.everyMs} ms; it must be above 0 and at most ${SPEECH_EVERY_CEILING_MS}`,
    )
  const listeners = new Set<() => void>()
  let held: Held | null = null
  let stopReading: (() => void) | undefined
  let gone = false

  const put = (next: Held | null) => {
    const changed = !reads(held, next)
    held = next
    if (changed) for (const listener of Array.from(listeners)) listener()
  }

  const port: CallPort = {
    read: () =>
      held === null
        ? { kind: 'idle' }
        : { kind: 'in-call', session: held.session, since: held.since, spans: held.spans.spans },
    now: deps.now,
    subscribe(listener) {
      if (gone) return () => {}
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }

  return {
    hand() {
      if (!gone)
        stopReading ??= deps.every(deps.everyMs, () =>
          put(sampled(held, deps.watched(), deps.now())),
        )
      return port
    },
    shut() {
      gone = true
      stopReading?.()
      stopReading = undefined
      put(null)
      listeners.clear()
    },
  }
}
