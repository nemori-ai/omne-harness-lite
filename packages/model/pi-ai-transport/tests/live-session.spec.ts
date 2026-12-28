import { judgeContentBlock, type ContentBlock } from '@omne-harness/content-block'
import { decodeModelOperationId, type ModelOperationId } from '@omne-harness/model-contract'
import type { LiveFact } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { openLiveSession, type LiveSessionInput, type LiveSocket } from '../src/live/session.ts'

const op = (label: string): ModelOperationId => {
  const decoded = decodeModelOperationId(`mop_${label}`)
  if (!('ok' in decoded)) throw new Error(label)
  return decoded.ok
}
const text = (value: string): ContentBlock => {
  const visibility = { toHuman: true, toModel: true }
  const judged = judgeContentBlock({ kind: 'text', id: 'say', text: value, visibility })
  if (!('ok' in judged)) throw new Error('invalid text block')
  return judged.ok
}
const START = { type: 'session.start', event_id: 'start' }

function world(
  options: Readonly<{
    throws?: boolean
    stopped?: boolean
    timer?: LiveSessionInput['timer']
  }> = {},
) {
  const sent: unknown[] = []
  const listeners = new Map<string, ((event: { data?: unknown }) => void)[]>()
  const seen = { url: '', headers: {} as Readonly<Record<string, string>>, closes: 0, ends: 0 }
  const socket: LiveSocket = {
    send: data => void sent.push(JSON.parse(data)),
    close: () => {
      seen.closes += 1
    },
    addEventListener: (type, listener) =>
      void listeners.set(type, [...(listeners.get(type) ?? []), listener]),
  }
  const emit = (type: string, data?: unknown) =>
    listeners.get(type)?.forEach(listener => listener({ data }))
  const stop = new AbortController()
  if (options.stopped === true) stop.abort()
  const session = openLiveSession({
    url: new URL('wss://live.test.invalid/v1/live/sessions'),
    headers: { authorization: 'Bearer synthetic' },
    start: START,
    accounting: { place: 'live.test.invalid', costUnit: 'USD' },
    append: { most: 500, count: async text => text.length },
    socket: (url, headers) => {
      if (options.throws === true) throw new Error('synthetic-connect-failure')
      seen.url = url.href
      seen.headers = headers
      return socket
    },
    signal: stop.signal,
    ended: () => {
      seen.ends += 1
    },
    ...(options.timer === undefined ? {} : { timer: options.timer }),
  })
  const facts = session.facts[Symbol.asyncIterator]()
  return {
    session,
    facts,
    sent,
    seen,
    stop,
    open: () => emit('open'),
    say: (message: unknown) => emit('message', JSON.stringify(message)),
    raw: (data: unknown) => emit('message', data),
    gone: () => emit('close'),
    failed: () => emit('error'),
  }
}
async function drain(facts: AsyncIterator<LiveFact>) {
  const all: LiveFact[] = []
  for (;;) {
    const next = await facts.next()
    if (next.done === true) return all
    all.push(next.value)
  }
}

describe('a live session over one socket', () => {
  it('connects with the headers, starts the session once open, and reads the messages as facts', async () => {
    const w = world()
    expect(w.seen).toMatchObject({
      url: 'wss://live.test.invalid/v1/live/sessions',
      headers: { authorization: 'Bearer synthetic' },
    })
    expect(w.sent).toEqual([])
    w.open()
    expect(w.sent).toEqual([START])
    w.say({ type: 'session.started', session: { expires_at: null } })
    w.raw('not json')
    w.say({ type: 'session.closed', usage: { seconds: 3 } })
    w.gone()
    const facts = await drain(w.facts)
    expect(facts.map(fact => fact.kind)).toEqual(['opened', 'account', 'closed'])
    expect(w.seen.ends).toBe(1)
  })

  it('says a command once open, refuses one before, and answers one it cannot carry as refused', async () => {
    const w = world()
    const say = { type: 'say', use: 'context', about: null, content: [text('noted')] } as const
    expect(w.session.input.send(say, op('early'))).toBe('closed')
    w.open()
    expect(w.session.input.send(say, op('said'))).toBe('sent')
    expect(w.sent.at(-1)).toEqual({
      type: 'session.thinking.append',
      event_id: op('said'),
      delegation_id: null,
      content: 'noted',
    })
    const picture = { ...say, content: [{ kind: 'image' }] } as never
    expect(w.session.input.send(picture, op('picture'))).toBe('sent')
    expect(await w.facts.next()).toEqual({
      done: false,
      value: {
        kind: 'command',
        id: op('picture'),
        outcome: { rejected: { code: null, message: 'content-not-text' } },
      },
    })
    w.gone()
    expect(w.session.input.send(say, op('late'))).toBe('closed')
  })

  it('sends voice while open, drops it before and after, and drops another modality', () => {
    const w = world()
    const voice = { modality: 'voice', bytes: new Uint8Array([1]) } as const
    expect(w.session.input.media(voice)).toBe('dropped')
    w.open()
    expect(w.session.input.media(voice)).toBe('sent')
    expect(w.session.input.media({ modality: 'image', bytes: new Uint8Array([1]) })).toBe('dropped')
    w.failed()
    expect(w.session.input.media(voice)).toBe('dropped')
    expect(
      w.sent.filter(message => (message as { type: string }).type !== 'session.start'),
    ).toHaveLength(1)
  })

  it('asks the upstream to close only while open', () => {
    const w = world()
    w.session.input.close()
    w.open()
    w.session.input.close()
    expect(w.sent.at(-1)).toEqual({ type: 'session.close', event_id: 'close' })
    expect(w.sent).toHaveLength(2)
  })

  it('lets go of the socket when the reader stops, or the call stops, and ends once', async () => {
    const reader = world()
    reader.open()
    const pending = reader.facts.next()
    expect(await reader.facts.return?.()).toEqual({ done: true, value: undefined })
    expect(await pending).toEqual({ done: true, value: undefined })
    expect(reader.seen.closes).toBe(1)
    reader.gone()
    expect(reader.seen.ends).toBe(1)

    const stopped = world()
    stopped.stop.abort()
    expect(stopped.seen.closes).toBe(1)
    expect(await drain(stopped.facts)).toEqual([])
    expect(stopped.seen.ends).toBe(1)
  })

  it('hands a message to a reader already waiting for it, and none that comes after the socket is gone', async () => {
    const w = world()
    w.open()
    const waiting = w.facts.next()
    w.say({ type: 'session.paused' })
    expect(await waiting).toEqual({
      done: false,
      value: { kind: 'event', event: { t: 'asleep', on: true } },
    })
    w.gone()
    w.say({ type: 'session.resumed' })
    expect(await drain(w.facts)).toEqual([])
  })

  it('gives out the segment still open when the socket fails, before the facts end', async () => {
    const w = world()
    w.open()
    w.say({ type: 'session.input_transcript.delta', start_ms: 0, end_ms: 200, delta: ' Hello' })
    w.failed()
    expect(await drain(w.facts)).toEqual([
      {
        kind: 'event',
        event: { t: 'transcript', who: 'caller', startMs: 0, endMs: 200, text: 'Hello' },
      },
    ])
  })

  it('takes a call stopped before its session was made as gone at once, without starting it', async () => {
    const w = world({ stopped: true })
    expect(w.seen.closes).toBe(1)
    expect(w.seen.ends).toBe(1)
    w.open()
    expect(w.sent).toEqual([])
    expect(await drain(w.facts)).toEqual([])
  })

  it('takes a socket that cannot be made as a connection gone at once', async () => {
    const w = world({ throws: true })
    expect(await drain(w.facts)).toEqual([])
    expect(w.seen.ends).toBe(1)
    expect(w.session.input.media({ modality: 'voice', bytes: new Uint8Array([1]) })).toBe('dropped')
  })

  it('holds context writes during an active caller turn until delegation or model output commits, while directives pass straight through', () => {
    const w = world()
    w.open()
    w.say({ type: 'session.input_transcript.delta', start_ms: 0, end_ms: 200, delta: 'check ' })
    const ctx1 = { type: 'say', use: 'context', about: null, content: [text('note-a')] } as const
    const ctx1Dup = { type: 'say', use: 'context', about: null, content: [text('note-a')] } as const
    const ctx2 = { type: 'say', use: 'context', about: null, content: [text('note-b')] } as const
    const dir = { type: 'say', use: 'directive', about: null, content: [text('stop')] } as const

    expect(w.session.input.send(ctx1, op('c1'))).toBe('sent')
    expect(w.session.input.send(ctx1Dup, op('c1dup'))).toBe('sent')
    expect(w.session.input.send(ctx2, op('c2'))).toBe('sent')
    expect(w.sent).toEqual([START])

    expect(w.session.input.send(dir, op('d1'))).toBe('sent')
    expect(w.sent.at(-1)).toEqual({
      type: 'session.instructions.append',
      event_id: op('d1'),
      delegation_id: null,
      content: 'stop',
    })

    w.say({
      type: 'session.delegation.created',
      offset_ms: 350,
      delegation: { id: 'del_1', type: 'delegation', target: 'client' },
    })
    expect(w.sent.slice(2)).toEqual([
      {
        type: 'session.thinking.append',
        event_id: op('c1dup'),
        delegation_id: null,
        content: 'note-a',
      },
      {
        type: 'session.thinking.append',
        event_id: op('c2'),
        delegation_id: null,
        content: 'note-b',
      },
    ])

    w.say({ type: 'session.input_transcript.delta', start_ms: 500, end_ms: 700, delta: 'thanks' })
    const ctx3 = { type: 'say', use: 'context', about: null, content: [text('note-c')] } as const
    expect(w.session.input.send(ctx3, op('c3'))).toBe('sent')
    expect(w.sent).toHaveLength(4)
    w.say({ type: 'session.output_transcript.delta', start_ms: 720, end_ms: 820, delta: 'Sure' })
    expect(w.sent.slice(4)).toEqual([
      {
        type: 'session.thinking.append',
        event_id: op('c3'),
        delegation_id: null,
        content: 'note-c',
      },
    ])

    const ctxImmediate = {
      type: 'say',
      use: 'context',
      about: null,
      content: [text('note-immediate')],
    } as const
    expect(w.session.input.send(ctxImmediate, op('cImm'))).toBe('sent')
    expect(w.sent.at(-1)).toEqual({
      type: 'session.thinking.append',
      event_id: op('cImm'),
      delegation_id: null,
      content: 'note-immediate',
    })

    w.say({ type: 'session.input_transcript.delta', start_ms: 900, end_ms: 950, delta: 'bye' })
    const ctx4 = { type: 'say', use: 'context', about: null, content: [text('note-d')] } as const
    expect(w.session.input.send(ctx4, op('c4'))).toBe('sent')
    w.session.input.close()
    expect(w.sent.slice(-2)).toEqual([
      {
        type: 'session.thinking.append',
        event_id: op('c4'),
        delegation_id: null,
        content: 'note-d',
      },
      { type: 'session.close', event_id: 'close' },
    ])
  })

  it('flushes buffered context writes when the turn safety cap expires and clears pending writes on end', () => {
    const timers: { ms: number; fire: () => void; cancelled: boolean }[] = []
    const timer = (ms: number, fire: () => void) => {
      const entry = { ms, fire, cancelled: false }
      timers.push(entry)
      return () => {
        entry.cancelled = true
      }
    }
    const w = world({ timer })
    w.open()
    w.say({ type: 'session.started', session: { id: 's1' } })
    expect(
      w.session.input.send(
        { type: 'say', use: 'context', about: null, content: [text('before-turn')] },
        op('c0'),
      ),
    ).toBe('sent')
    expect(w.sent).toHaveLength(2)

    w.say({ type: 'session.input_transcript.delta', start_ms: 0, end_ms: 100, delta: 'hi' })
    w.say({ type: 'session.input_transcript.delta', start_ms: 100, end_ms: 200, delta: ' there' })
    expect(timers.filter(t => t.ms === 5000)[0]?.cancelled).toBe(true)

    expect(
      w.session.input.send(
        { type: 'say', use: 'context', about: 'del_a', content: [text('same')] },
        op('ca'),
      ),
    ).toBe('sent')
    expect(
      w.session.input.send(
        { type: 'say', use: 'context', about: 'del_b', content: [text('same')] },
        op('cb'),
      ),
    ).toBe('sent')
    expect(w.sent).toHaveLength(2)

    const capTimer = timers.filter(t => t.ms === 5000 && !t.cancelled).at(-1)!
    capTimer.fire()
    expect(w.sent.slice(2)).toEqual([
      {
        type: 'session.thinking.append',
        event_id: op('ca'),
        delegation_id: 'del_a',
        content: 'same',
      },
      {
        type: 'session.thinking.append',
        event_id: op('cb'),
        delegation_id: 'del_b',
        content: 'same',
      },
    ])

    w.say({ type: 'session.input_transcript.delta', start_ms: 300, end_ms: 400, delta: 'wait' })
    expect(
      w.session.input.send(
        { type: 'say', use: 'context', about: null, content: [text('dropped-on-abort')] },
        op('cdrop'),
      ),
    ).toBe('sent')
    w.stop.abort()
    expect(w.sent).toHaveLength(4)
  })
})
