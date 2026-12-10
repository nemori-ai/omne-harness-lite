import type { LiveAsk } from '@omne-harness/model-contract'
import type { LiveFact, LiveSession } from '@omne-harness/model-contract/provider'
import type { RouteAccounting } from '../config.ts'
import { sendLiveDecide, type LiveDecider } from './decide.ts'
import { transcriptSegments, unrefTimer } from './segments.ts'
import { commandMessage, deltaIdOf, factsOf, LIVE_CLOSE, mediaMessage } from './wire.ts'

export type { LiveDecider }

/** The part of a WebSocket a session uses; Node's own `WebSocket` is one. */
export type LiveSocket = Readonly<{
  send(data: string): void
  close(): void
  addEventListener(
    type: 'open' | 'message' | 'close' | 'error',
    listener: (event: Readonly<{ data?: unknown }>) => void,
  ): void
}>
export type LiveSocketFactory = (url: URL, headers: Readonly<Record<string, string>>) => LiveSocket

export type LiveSessionInput = Readonly<{
  url: URL
  headers: Readonly<Record<string, string>>
  start: Readonly<Record<string, unknown>>
  accounting: Pick<RouteAccounting, 'place' | 'costUnit' | 'generation'>
  /** The questions of the request, weighed on the decisions of the upstream. */
  asks?: readonly LiveAsk[]
  decide?: LiveDecider
  socket: LiveSocketFactory
  signal: AbortSignal
  /** The socket is gone: its connection seat is free again. Called once. */
  ended(): void
}>

type Phase = 'connecting' | 'open' | 'gone'

/** The facts of one session as they come, read once; ending them lets every waiting read finish. */
export function factQueue(gone: () => boolean, stop: () => void) {
  const queue: LiveFact[] = []
  const waiting: ((result: IteratorResult<LiveFact>) => void)[] = []
  const facts: AsyncIterable<LiveFact> = {
    [Symbol.asyncIterator]: () => ({
      next: () => {
        const fact = queue.shift()
        if (fact !== undefined) return Promise.resolve({ done: false, value: fact })
        if (gone()) return Promise.resolve({ done: true, value: undefined })
        return new Promise(resolve => waiting.push(resolve))
      },
      return: () => {
        stop()
        return Promise.resolve({ done: true, value: undefined })
      },
    }),
  }
  return {
    facts,
    push(fact: LiveFact) {
      const next = waiting.shift()
      if (next === undefined) queue.push(fact)
      else next({ done: false, value: fact })
    },
    end() {
      for (const next of waiting.splice(0)) next({ done: true, value: undefined })
    },
  }
}

/** One live session over one socket: its messages read as facts, commands and media said as messages. */
export function openLiveSession(input: LiveSessionInput): LiveSession {
  const open = new AbortController()
  let phase: Phase = 'connecting'
  let socket: LiveSocket | null = null
  const finish = () => {
    if (phase === 'gone') return
    phase = 'gone'
    open.abort()
    input.signal.removeEventListener('abort', finish)
    socket?.close()
    segments.end()
    end()
    input.ended()
  }
  const { facts, push, end } = factQueue(() => phase === 'gone', finish)
  const segments = transcriptSegments({ emit: push, timer: unrefTimer, asks: input.asks ?? [] })
  const say = (message: Readonly<Record<string, unknown>>) => socket?.send(JSON.stringify(message))

  try {
    socket = input.socket(input.url, input.headers)
    socket.addEventListener('open', () => {
      if (phase !== 'connecting') return
      phase = 'open'
      say(input.start)
    })
    socket.addEventListener('message', ({ data }) => {
      if (phase === 'gone' || typeof data !== 'string') return
      let message: unknown
      try {
        message = JSON.parse(data)
      } catch {
        return
      }
      const id = deltaIdOf(message)
      for (const fact of factsOf(message, input.accounting)) segments.take(fact, id)
    })
    socket.addEventListener('close', finish)
    socket.addEventListener('error', finish)
    input.signal.addEventListener('abort', finish)
    if (input.signal.aborted) finish()
  } catch {
    finish()
  }

  return {
    facts,
    input: {
      send(command, id) {
        if (phase !== 'open') return 'closed'
        if (command.type === 'decide')
          return sendLiveDecide({
            command,
            id,
            decide: input.decide,
            signal: open.signal,
            gone: () => phase === 'gone',
            emitEvent: fact => segments.take(fact),
            emitCommand: push,
          })
        const message = commandMessage(command, id)
        if (message === null)
          push({
            kind: 'command',
            id,
            outcome: { rejected: { code: null, message: 'content-not-text' } },
          })
        else say(message)
        return 'sent'
      },
      media(frame) {
        const message = phase === 'open' ? mediaMessage(frame) : null
        if (message === null) return 'dropped'
        say(message)
        return 'sent'
      },
      close() {
        if (phase === 'open') say(LIVE_CLOSE)
      },
    },
  }
}
