import { describe, expect, it } from 'vitest'
import { concealing } from '../src/conceal.ts'
import { HttpLine } from '../src/http-line.ts'

const KEY = 'k/7f3a"9b1c'

describe('what the peer answers holds no credential of the request', () => {
  it.each([
    ['as it was sent', [KEY], `no such key ${KEY}.`, 'no such key ***.'],
    ['in an address', [KEY], `/mcp?key=${encodeURIComponent(KEY)}&a=1`, '/mcp?key=***&a=1'],
    ['inside a JSON text', [KEY], JSON.stringify({ message: KEY }), '{"message":"***"}'],
    ['without the word before it', ['Bearer secret-token'], 'bad secret-token', 'bad ***'],
    ['a short word of it is left', ['Bearer secret-token'], 'send a Bearer', 'send a Bearer'],
    ['one of 8 characters', ['12345678'], 'bad 12345678', 'bad ***'],
    ['one of 7 is left', ['1234567'], 'bad 1234567', 'bad 1234567'],
    ['the longer of two that overlap goes whole', ['abcdefgh', 'abcdefghij'], 'abcdefghij', '***'],
    ['with several spaces between', ['Token  secret-token'], 'secret-token', '***'],
    ['nothing was sent', [], `no such key ${KEY}`, `no such key ${KEY}`],
  ])('%s', (_, secrets, text, shown) => {
    expect(concealing(secrets)(text)).toBe(shown)
  })

  const REQUEST = {
    text: '{}',
    headers: new Headers(),
    parameters: new Map([['key', KEY]]),
    secrets: [KEY],
  }
  const live = new AbortController().signal
  const answering = (body: string, init: ResponseInit) =>
    new HttpLine('http://peer.test/mcp', async () => new Response(body, init))
  const refusal = `bad request: /mcp?key=${encodeURIComponent(KEY)}`
  const told = 'bad request: /mcp?key=***'

  it('in the body of a refusal, on a POST and on the GET', async () => {
    const line = answering(refusal, { status: 400 })
    expect(await line.send(REQUEST, live)).toMatchObject({ kind: 'status', body: told })
    expect(await line.openGet(REQUEST, live)).toMatchObject({ kind: 'status', body: told })
  })

  it.each([
    ['one JSON answer', 'application/json', refusal],
    ['a stream of messages', 'text/event-stream', `data: ${refusal}\n\n`],
  ])('in %s', async (_, type, body) => {
    const line = answering(body, { headers: { 'content-type': type } })
    const sent = await line.send(REQUEST, live)
    if (sent.kind !== 'stream') throw new Error(sent.kind)
    const messages: string[] = []
    for await (const message of sent.messages) messages.push(message)
    expect(messages).toEqual([told])
  })

  it('and in the stream the peer keeps open', async () => {
    const line = answering(`event: endpoint\ndata: /m\n\ndata: ${refusal}\n\n`, {
      headers: { 'content-type': 'text/event-stream' },
    })
    const opened = await line.openGet(REQUEST, live)
    if (opened.kind !== 'stream') throw new Error(opened.kind)
    opened.enter('http://peer.test/m')
    const first = await line.events[Symbol.asyncIterator]().next()
    expect(first.value).toEqual({ kind: 'line', text: told })
    await line.close()
  })
})
