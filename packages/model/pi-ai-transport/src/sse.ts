// Derived from pi 1.0.0 openai-codex-responses.ts parseSSE, commit a13d35a742c6ef8462812a28fbe1d8c8b7431c32.
// Copyright (c) 2025 Mario Zechner. MIT: ../LICENSE.pi. See provenance.json.

import { closeIterable, closeSourceOnEarlyEnd } from './iteration.ts'

export type SseFailureReason = 'non-byte' | 'invalid-utf8' | 'event-too-large' | 'unterminated'

const MESSAGES: Readonly<Record<SseFailureReason, string>> = {
  'non-byte': 'SSE stream chunk is not a Uint8Array',
  'invalid-utf8': 'SSE stream is not valid UTF-8',
  'event-too-large': 'SSE event exceeds the configured byte limit',
  unterminated: 'SSE stream ends inside an event',
}

export class SseProtocolError extends Error {
  readonly reason: SseFailureReason

  constructor(reason: SseFailureReason) {
    super(MESSAGES[reason])
    this.name = 'SseProtocolError'
    this.reason = reason
  }
}

export const OVERSIZED_EVENT: unique symbol = Symbol('oversized-event')

export type SseEvent = string | typeof OVERSIZED_EVENT

export type Oversized = 'fail' | 'skip'

export function readSseEvents(
  body: AsyncIterable<Uint8Array>,
  maxEventBytes: number,
): AsyncGenerator<string, void, undefined>
export function readSseEvents(
  body: AsyncIterable<Uint8Array>,
  maxEventBytes: number,
  oversized: Oversized,
): AsyncGenerator<SseEvent, void, undefined>
export function readSseEvents(
  body: AsyncIterable<Uint8Array>,
  maxEventBytes: number,
  oversized: Oversized = 'fail',
): AsyncGenerator<SseEvent, void, undefined> {
  if (!Number.isSafeInteger(maxEventBytes) || maxEventBytes < 1)
    throw new RangeError('maxEventBytes must be a positive integer')
  return closeSourceOnEarlyEnd(frameEvents(body, maxEventBytes, oversized), () =>
    closeIterable(body),
  )
}

async function* frameEvents(
  body: AsyncIterable<Uint8Array>,
  maximum: number,
  oversized: Oversized,
): AsyncGenerator<SseEvent, void, undefined> {
  const decoder = new TextDecoder('utf-8', { fatal: true })
  const framer = createFramer(maximum, oversized)
  for await (const chunk of body) {
    if (!(chunk instanceof Uint8Array)) throw new SseProtocolError('non-byte')
    yield* framer.read(decode(decoder, chunk))
  }
  decode(decoder, undefined)
  framer.finish()
}

function decode(decoder: InstanceType<typeof TextDecoder>, chunk: Uint8Array | undefined): string {
  try {
    return chunk === undefined ? decoder.decode() : decoder.decode(chunk, { stream: true })
  } catch (error) {
    if (error instanceof TypeError) throw new SseProtocolError('invalid-utf8')
    throw error
  }
}

function createFramer(maximum: number, oversized: Oversized) {
  /** The start of a line whose end did not come yet. */
  let line = ''
  let lines: string[] = []
  let bytes = 0
  let previousCR = false
  let dropping = false
  let inLine = false

  function endLine(): string | undefined {
    if (!line.length) {
      const event = lines.length ? lines.join('\n') : undefined
      lines = []
      bytes = 0
      return event
    }
    const colon = line.indexOf(':')
    const name = colon < 0 ? line : line.slice(0, colon)
    if (name === 'data') lines.push(colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, ''))
    line = ''
    return undefined
  }

  /** Takes one more piece of the current line, with the end of the line or without. */
  function take(piece: string, ended: boolean): SseEvent | undefined {
    inLine ||= piece.length > 0
    if (!dropping) {
      bytes += Buffer.byteLength(piece) + (ended ? 1 : 0)
      if (bytes <= maximum) line += piece
      else if (oversized === 'fail') throw new SseProtocolError('event-too-large')
      else {
        dropping = true
        line = ''
        lines = []
      }
    }
    if (!ended) return undefined
    const blank = !inLine
    inLine = false
    if (!dropping) return endLine()
    if (!blank) return undefined
    dropping = false
    bytes = 0
    return OVERSIZED_EVENT
  }

  return {
    *read(text: string): Generator<SseEvent, void, undefined> {
      if (text === '') return
      let from = previousCR && text.startsWith('\n') ? 1 : 0
      previousCR = text.endsWith('\r')
      let lf = text.indexOf('\n', from)
      let cr = text.indexOf('\r', from)
      while (lf >= 0 || cr >= 0) {
        const end = cr < 0 || (lf >= 0 && lf < cr) ? lf : cr
        const event = take(text.slice(from, end), true)
        if (event !== undefined) yield event
        from = end === cr && lf === cr + 1 ? end + 2 : end + 1
        if (lf >= 0 && lf < from) lf = text.indexOf('\n', from)
        if (cr >= 0 && cr < from) cr = text.indexOf('\r', from)
      }
      if (from < text.length) take(text.slice(from), false)
    },
    finish(): void {
      if (line.length || lines.length || dropping) throw new SseProtocolError('unterminated')
    },
  }
}
