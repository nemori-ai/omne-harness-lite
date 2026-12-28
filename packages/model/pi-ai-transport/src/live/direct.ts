import type { LiveNotOpened } from '@omne-harness/model-contract'
import type { LiveDevice, LiveSession } from '@omne-harness/model-contract/provider'
import type { RouteAccounting } from '../config.ts'
import { transcriptSegments, unrefTimer } from './segments.ts'
import { factQueue, type LiveSocket, type LiveSocketFactory } from './session.ts'
import type { LiveAsk } from '@omne-harness/model-contract'
import { commandOutbox, type AppendLimit } from './outbox.ts'
import { liveRefusal, type LiveRefusal } from './refusal.ts'
import { deltaIdOf, factsOf, LIVE_CLOSE } from './wire.ts'

/** What the upstream answered to the making of a session; a throw is an answer not known. */
export type LiveCreateAnswer = Readonly<{ status: number; body: string }>
export type LiveCreate = (
  input: Readonly<{
    url: URL
    headers: Readonly<Record<string, string>>
    body: string
    signal: AbortSignal
  }>,
) => Promise<LiveCreateAnswer>

export const fetchCreate: LiveCreate = async ({ url, headers, body, signal }) => {
  const response = await fetch(url, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/json' },
    body,
    signal,
  })
  return { status: response.status, body: await response.text() }
}

type Body = Readonly<Record<string, unknown>>
export type DirectSessionInput = Readonly<{
  url: URL
  headers: Readonly<Record<string, string>>
  bodies: readonly [Body, ...Body[]]
  device: LiveDevice
  accounting: Pick<RouteAccounting, 'place' | 'costUnit' | 'generation'>
  /** The questions of the request, weighed on the decisions of the upstream. */
  asks?: readonly LiveAsk[]
  append: AppendLimit
  create: LiveCreate
  socket: LiveSocketFactory
  signal: AbortSignal
  /** The session is gone: its connection seat is free again. Called once. */
  ended(): void
}>

type Phase = 'making' | 'answering' | 'attaching' | 'open' | 'gone'
type Made = Readonly<{ session: string; sdp: string }>

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function madeOf(body: string): Made | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return null
  }
  if (!isRecord(parsed) || !isRecord(parsed.session) || !isRecord(parsed.transport)) return null
  const { id } = parsed.session
  const { sdp } = parsed.transport
  return typeof id === 'string' && id !== '' && typeof sdp === 'string' && sdp !== ''
    ? { session: id, sdp }
    : null
}

/** The side channel of a made session: the same interface, its number, then `attach`, on a socket. */
export function attachUrl(made: URL, session: string): URL {
  const url = new URL(made.href)
  url.protocol = 'wss:'
  url.pathname = `${url.pathname.replace(/\/$/u, '')}/${encodeURIComponent(session)}/attach`
  return url
}

/** Made at most once with the offer: only a clear no about the history asks again, with a shorter one. The number is
 *  told and the device answered before the side channel is attached. */
export function openDirectSession(input: DirectSessionInput): LiveSession {
  const making = new AbortController()
  const seen = new Set<string>()
  let phase: Phase = 'making'
  let socket: LiveSocket | null = null
  const notOpened = (reason: LiveNotOpened) => {
    try {
      input.device.notOpened(reason)
    } catch {
      // The device side is told at most once; a throw there does not hold the session.
    }
  }
  const finish = () => {
    if (phase === 'gone') return
    if (phase === 'making') notOpened('unknown')
    phase = 'gone'
    making.abort()
    input.signal.removeEventListener('abort', finish)
    socket?.close()
    outbox.end()
    segments.end()
    end()
    input.ended()
  }
  const { facts, push, end } = factQueue(() => phase === 'gone', finish)
  const segments = transcriptSegments({ emit: push, timer: unrefTimer, asks: input.asks ?? [] })
  const outbox = commandOutbox({
    say: message => socket?.send(JSON.stringify(message)),
    push,
    append: input.append,
    timer: unrefTimer,
  })
  const hear = (data: unknown) => {
    if (phase === 'gone' || typeof data !== 'string') return
    let message: unknown
    try {
      message = JSON.parse(data)
    } catch {
      return
    }
    const id = deltaIdOf(message)
    if (id !== null) {
      if (seen.has(id)) return
      seen.add(id)
    }
    for (const fact of factsOf(message, input.accounting)) {
      const heard = fact.kind === 'media' ? null : outbox.heard(fact)
      if (heard !== null) segments.take(heard, id)
    }
  }
  const attach = (made: Made) => {
    phase = 'attaching'
    socket = input.socket(attachUrl(input.url, made.session), input.headers)
    socket.addEventListener('open', () => {
      if (phase === 'attaching') phase = 'open'
    })
    socket.addEventListener('message', ({ data }) => hear(data))
    socket.addEventListener('close', finish)
    socket.addEventListener('error', finish)
  }
  const made = async (made: Made) => {
    phase = 'answering'
    push({ kind: 'upstream', session: made.session })
    let given = false
    try {
      given = await input.device.answer(made.sdp)
    } catch {
      given = false
    }
    if (phase !== 'answering') return
    if (given) attach(made)
    else finish()
  }
  const ask = async (body: Body): Promise<'made' | LiveRefusal | null> => {
    const answer = await input.create({
      url: input.url,
      headers: input.headers,
      body: JSON.stringify(body),
      signal: making.signal,
    })
    if (phase !== 'making') return null
    const { status } = answer
    if (status < 200 || status >= 300) return liveRefusal(status, answer.body)
    const known = madeOf(answer.body)
    if (known === null) return null
    await made(known)
    return 'made'
  }
  const make = async () => {
    let refusal: LiveRefusal | null = null
    for (const body of input.bodies) {
      const answer = await ask(body)
      if (answer === 'made') return
      if (answer === null) return finish()
      refusal = answer
      if (!answer.shorter) break
    }
    if (phase !== 'making' || refusal === null) return
    phase = 'answering'
    notOpened(refusal.reason)
    push({ kind: 'refused', fault: refusal.fault })
    finish()
  }

  input.signal.addEventListener('abort', finish)
  if (input.signal.aborted) finish()
  else void make().catch(finish)

  return {
    facts,
    input: {
      send(command, id) {
        if (phase !== 'open') return 'closed'
        outbox.send(command, id)
        return 'sent'
      },
      media: () => 'dropped',
      close() {
        if (phase === 'open') outbox.last(LIVE_CLOSE)
      },
    },
  }
}
