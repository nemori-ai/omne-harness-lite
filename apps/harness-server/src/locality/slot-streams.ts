import { randomUUID } from 'node:crypto'
import { ABORTED, unlessAborted } from '@omne-harness/time-source'
import { createPrincipalCalls, type PrincipalCallsOptions, type SlotAccess } from './slot-reads.ts'

type Op = 'open' | 'next' | 'close'

type Live = {
  readonly frames: AsyncIterator<unknown>
  readonly stop: AbortController
  touched: number
  pending: boolean
}

type Opened =
  | Readonly<{ kind: 'opened'; id: string; first: unknown }>
  | Readonly<{ kind: 'not-here'; first: unknown }>
  | Readonly<{ kind: 'done' }>
type Stepped = Readonly<{ kind: 'frame'; frame: unknown }> | Readonly<{ kind: 'done' }>

export type SlotStreamsOptions = Omit<PrincipalCallsOptions<Op>, 'ops'> &
  Readonly<{
    open(input: SlotAccess, signal: AbortSignal): AsyncIterable<unknown>
    /** The first frame of a slot that does not have the stream. */
    notHere(first: unknown): boolean
    /** The last frame when a slot that may have the stream cannot be asked. */
    lost(diagnostic: string): unknown
    now(): number
    idleMs?: number
  }>

/** A stream is observed on the slot that has it: each slot is opened in turn until one does. */
export type SlotStreams = Readonly<{
  observe(input: SlotAccess, signal: AbortSignal): AsyncIterable<unknown>
  withdraw(): void
}>

const IDLE_MS = 120_000

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

function heldStreams(options: SlotStreamsOptions) {
  const live = new Map<string, Live>()
  const close = async (id: string): Promise<void> => {
    const one = live.get(id)
    if (one === undefined) return
    live.delete(id)
    one.stop.abort()
    await one.frames.return?.().catch(() => undefined)
  }
  const sweep = (): void => {
    const before = options.now() - (options.idleMs ?? IDLE_MS)
    for (const [id, one] of live) if (!one.pending && one.touched < before) void close(id)
  }
  const ops: Readonly<Record<Op, (input: SlotAccess) => Promise<unknown>>> = {
    async open(input): Promise<Opened> {
      sweep()
      const stop = new AbortController()
      const frames = options.open(input, stop.signal)[Symbol.asyncIterator]()
      const first = await frames.next()
      if (first.done === true) return { kind: 'done' }
      if (options.notHere(first.value)) {
        stop.abort()
        await frames.return?.().catch(() => undefined)
        return { kind: 'not-here', first: first.value }
      }
      const id = randomUUID()
      live.set(id, { frames, stop, touched: options.now(), pending: false })
      return { kind: 'opened', id, first: first.value }
    },
    async next(input): Promise<Stepped | undefined> {
      const one = live.get(String(input['id']))
      if (one === undefined) return undefined
      one.pending = true
      try {
        const step = await one.frames.next()
        if (step.done !== true) return { kind: 'frame', frame: step.value }
        await close(String(input['id']))
        return { kind: 'done' }
      } finally {
        one.touched = options.now()
        one.pending = false
      }
    },
    async close(input) {
      await close(String(input['id']))
      return { kind: 'closed' }
    },
  }
  return { ops, closeAll: () => Promise.all([...live.keys()].map(close)) }
}

const said = (asked: { kind: string; diagnostic?: string }): string =>
  asked.diagnostic ?? `slot_${asked.kind}`

export function createSlotStreams(options: SlotStreamsOptions): SlotStreams {
  const held = heldStreams(options)
  const calls = createPrincipalCalls({ ...options, ops: held.ops })
  const { locality } = options

  async function* remote(slot: string, id: string, input: SlotAccess, signal: AbortSignal) {
    const unit = { kind: 'slot', slot } as const
    try {
      while (!signal.aborted) {
        const step = await unlessAborted(calls.send(unit, 'next', { ...input, id }), signal)
        if (step === ABORTED) return
        const answer = step.kind === 'answered' && isRecord(step.answer) ? step.answer : undefined
        if (answer?.['kind'] === 'done') return
        if (answer?.['kind'] !== 'frame') {
          yield options.lost(step.kind === 'answered' ? 'remote_stream_gone' : said(step))
          return
        }
        yield answer['frame']
      }
    } finally {
      void calls.send(unit, 'close', { ...input, id }).catch(() => undefined)
    }
  }

  async function* observe(input: SlotAccess, signal: AbortSignal) {
    const self = locality.selfSlot()
    const here = options.open(input, signal)[Symbol.asyncIterator]()
    const first = await here.next()
    if (first.done === true) return
    if (self === undefined || !options.notHere(first.value)) {
      try {
        yield first.value
        for (let step = await here.next(); step.done !== true; step = await here.next())
          yield step.value
      } finally {
        await here.return?.().catch(() => undefined)
      }
      return
    }
    await here.return?.().catch(() => undefined)
    let unreached: string | undefined
    for (const slot of locality.slots()) {
      if (slot === self || signal.aborted) continue
      const asked = await calls.send({ kind: 'slot', slot }, 'open', input)
      if (asked.kind !== 'answered' || !isRecord(asked.answer)) {
        unreached ??= asked.kind === 'answered' ? 'malformed_open' : said(asked)
        continue
      }
      const opened = asked.answer as Opened
      if (opened.kind === 'done') return
      if (opened.kind === 'not-here') continue
      yield opened.first
      yield* remote(slot, opened.id, input, signal)
      return
    }
    yield unreached === undefined ? first.value : options.lost(unreached)
  }

  return {
    observe: (input, signal) => ({ [Symbol.asyncIterator]: () => observe(input, signal) }),
    withdraw() {
      calls.withdraw()
      void held.closeAll()
    },
  }
}
