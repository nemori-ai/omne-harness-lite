import { afterEach, describe, expect, it } from 'vitest'
import { createHttpProtocolTransport } from '@omne-harness/sdk/core'
import { startLoopback, type LoopbackServer, type Reply } from './support/loopback.ts'

const servers: LoopbackServer[] = []
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => server.close()))
})

const OPEN = { kind: 'object', entries: [] } as const
const NOTES = { name: 'notes', major: 1 }
const json = (status: number, body: string): Reply => ({
  status,
  headers: { 'content-type': 'application/json; charset=utf-8' },
  body,
})
const NOT_OFFERED = '{"kind":"not-executed","reason":"not-offered"}'

async function transportFor(reply: Reply) {
  const server = await startLoopback(() => reply)
  servers.push(server)
  return createHttpProtocolTransport({ origin: server.origin })
}

const callOf = async (reply: Reply): Promise<unknown> =>
  (await transportFor(reply)).call({
    protocol: NOTES,
    operation: 'ping',
    messageId: 'm-1',
    body: OPEN,
  })

async function endOf(reply: Reply): Promise<unknown> {
  const stream = (await transportFor(reply)).observe({
    protocol: NOTES,
    observation: 'watch-all',
    messageId: 'm-1',
    open: OPEN,
    signal: new AbortController().signal,
  })
  return (await stream.next()).value
}

describe('the server says the protocol does not have this name (V3)', () => {
  it('a call is reported as not sent: nothing ran, so there is nothing to ask about again', async () => {
    expect(await callOf(json(404, NOT_OFFERED))).toEqual({ kind: 'not-sent' })
  })

  it('an observation ends as not sent', async () => {
    expect(await endOf(json(404, NOT_OFFERED))).toEqual({ kind: 'not-sent' })
  })

  it.each(['not-mounted', 'conflict'])(
    'the protocol is not served at all (%s): the same certain answer, for a call and an observation',
    async reason => {
      const reply = json(404, `{"kind":"not-executed","reason":"${reason}"}`)
      expect(await callOf(reply)).toEqual({ kind: 'not-sent' })
      expect(await endOf(reply)).toEqual({ kind: 'not-sent' })
    },
  )

  it('the registry cannot say what is served (503, unavailable): the same certain answer', async () => {
    const reply = json(503, '{"kind":"not-executed","reason":"unavailable"}')
    expect(await callOf(reply)).toEqual({ kind: 'not-sent' })
    expect(await endOf(reply)).toEqual({ kind: 'not-sent' })
  })

  it.each([
    ['a reason at the status of another', json(503, NOT_OFFERED)],
    ['unavailable at 404', json(404, '{"kind":"not-executed","reason":"unavailable"}')],
    [
      'a reason that is a property of every object',
      json(404, '{"kind":"not-executed","reason":"constructor"}'),
    ],
    ['another status', json(200, NOT_OFFERED)],
    ['another reason', json(404, '{"kind":"not-executed","reason":"other"}')],
    ['another kind', json(404, '{"kind":"executed","reason":"not-offered"}')],
    ['one member more', json(404, '{"kind":"not-executed","reason":"not-offered","more":1}')],
    ['not an object', json(404, '"not-offered"')],
    ['no body', { status: 404, body: '' }],
  ])('%s is not that answer: the call stays uncertain', async (_name, reply) => {
    expect(await callOf(reply)).toEqual({ kind: 'uncertain' })
    expect(await endOf(reply)).toEqual({ kind: 'uncertain' })
  })
})

describe('the server is too busy to take the request in (429 with the limit it hit)', () => {
  const busy: Reply = { status: 429, headers: { 'x-omne-limit': 'in-flight-requests' }, body: '' }

  it('a call is reported as not sent: the server refused it before reading it, so nothing ran', async () => {
    expect(await callOf(busy)).toEqual({ kind: 'not-sent' })
  })

  it('an observation ends as not sent', async () => {
    expect(await endOf(busy)).toEqual({ kind: 'not-sent' })
  })

  it('the header alone is not the refusal: an answer that carries it is still read as the answer', async () => {
    const answered: Reply = {
      status: 200,
      headers: { 'content-type': 'application/json', 'x-omne-limit': 'in-flight-requests' },
      body: '{"outcome":"succeeded","body":{}}',
    }
    expect(await callOf(answered)).toEqual({
      kind: 'answered',
      outcome: 'succeeded',
      body: { kind: 'object', entries: [] },
    })
  })

  it('asks the server nothing for the pause it named, doubled for each refusal in a row, and again at once after an answer', async () => {
    const replies: Reply[] = [
      {
        status: 429,
        headers: { 'x-omne-limit': 'in-flight-requests', 'retry-after': '2' },
        body: '',
      },
      {
        status: 429,
        headers: { 'x-omne-limit': 'in-flight-requests', 'retry-after': '2' },
        body: '',
      },
      json(200, '{"outcome":"succeeded","body":{}}'),
      json(200, '{"outcome":"succeeded","body":{}}'),
    ]
    let asked = 0
    const server = await startLoopback(() => replies[asked++] ?? json(500, '{}'))
    servers.push(server)
    let clock = 1_000_000
    const transport = createHttpProtocolTransport({ origin: server.origin, now: () => clock })
    const ask = () =>
      transport.call({ protocol: NOTES, operation: 'ping', messageId: 'm-1', body: OPEN })
    expect(await ask()).toEqual({ kind: 'not-sent' })
    clock += 1999
    expect(await ask()).toEqual({ kind: 'not-sent' })
    expect(asked).toBe(1)
    clock += 1
    expect(await ask()).toEqual({ kind: 'not-sent' })
    expect(asked).toBe(2)
    clock += 3999
    expect(await ask()).toEqual({ kind: 'not-sent' })
    expect(asked).toBe(2)
    // Another transport to the same server keeps the same pause.
    const other = createHttpProtocolTransport({ origin: server.origin, now: () => clock })
    expect(
      await other.call({ protocol: NOTES, operation: 'ping', messageId: 'm-2', body: OPEN }),
    ).toEqual({ kind: 'not-sent' })
    expect(asked).toBe(2)
    clock += 1
    expect(await ask()).toMatchObject({ kind: 'answered', outcome: 'succeeded' })
    expect(await ask()).toMatchObject({ kind: 'answered', outcome: 'succeeded' })
    expect(asked).toBe(4)
  })

  it('a 429 that does not name the limit is not that answer: it may come from elsewhere, so it stays uncertain', async () => {
    const bare: Reply = { status: 429, body: '' }
    expect(await callOf(bare)).toEqual({ kind: 'uncertain' })
    expect(await endOf(bare)).toEqual({ kind: 'uncertain' })
  })
})
