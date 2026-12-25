import type { SentFact } from '@omne-harness/model-contract/provider'
// @module-tag slow — starts an openssl child process and a real local HTTPS server, and waits for
import { IncomingMessage, type ServerResponse } from 'node:http'
import type { ProviderDiagnostic, TransportFact } from '@omne-harness/model-contract/provider'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { PiCredentialSlot, PiRouteAuth } from '../src/index.ts'
import type { NetworkInternals } from '../src/network.ts'
import { network, settle, watch } from './support/exchange.ts'
import {
  createCertificate,
  startBlackHole,
  startHttpsServer,
  type Certificate,
  type HttpsFixture,
  type RequestHandler,
} from './support/https-server.ts'
import { fixedRequest, testRecord } from './support/chat-record.ts'
import { LIMITS, sseBody } from './support/test-family.ts'
import { collect, slotFree, transportOver, type TransportUnderTest } from './support/transport.ts'

const PATH = '/api/v1/chat/completions'
const TEXT = (value: string): string => JSON.stringify({ kind: 'text', value })
const FRAME_LIMIT = 32_768 * 8 + 65_536
const STOP = JSON.stringify({ kind: 'stop' })
const COMPLETED: TransportFact = {
  kind: 'ended',
  termination: { kind: 'completed', reason: 'stop' },
}
const INTERRUPTED: TransportFact = {
  kind: 'ended',
  termination: { kind: 'interrupted', stop: 'confirmed' },
}
const RESPONSE: TransportFact = { kind: 'response', request: null }

let certificate: Certificate
beforeAll(() => {
  certificate = createCertificate()
})
afterAll(() => certificate.dispose())

type Scene = Readonly<{
  server: HttpsFixture
  resources: NetworkInternals
  transport: TransportUnderTest
}>

async function withTransport(
  handler: RequestHandler,
  body: (scene: Scene) => Promise<void>,
  options: Readonly<{
    maxConnections?: number
    auth?: PiRouteAuth
    credential?: PiCredentialSlot
  }> = {},
): Promise<void> {
  const server = await startHttpsServer(certificate, handler)
  const resources = network(server.ca, { maxConnections: options.maxConnections ?? 1 })
  const transport = transportOver(resources, {
    url: new URL(PATH, server.url).href,
    ...(options.auth !== undefined && { auth: options.auth }),
    ...(options.credential !== undefined && { credential: options.credential }),
  })
  try {
    await body({ server, resources, transport })
  } finally {
    await transport.close()
    await resources.close()
    await server.close()
  }
}

function answerSse(res: ServerResponse, text: string): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  res.end(text)
}

function failedWith(
  cause: string,
  diagnostic: string,
  upstreamStatus: string | null,
  marks: Readonly<{ throttled?: true; unsent?: true }> = {},
) {
  return {
    kind: 'ended',
    termination: { kind: 'failed', fault: { cause, diagnostic, upstreamStatus, ...marks } },
  }
}

describe('a start that sends', () => {
  it('sends once inside start, with the bearer credential and the fixed body, and ends with the decoder termination', async () => {
    await withTransport(
      res => answerSse(res, sseBody(TEXT('hel'), TEXT('lo'), STOP)),
      async ({ server, resources, transport }) => {
        const materialized = await transport.materialize()
        const arrival = server.nextRequest()
        const stream = materialized.start(new AbortController().signal)
        expect(transport.sends()).toBe(1)
        const request = await arrival
        expect(request).toMatchObject({ method: 'POST', path: PATH })
        expect(request.headers).toMatchObject({
          authorization: 'Bearer test-secret',
          'content-type': 'application/json',
          accept: 'text/event-stream',
        })
        expect(Buffer.from(request.body).toString()).toBe('{"model":"test-model","messages":0}')
        expect(await collect(stream)).toEqual([
          RESPONSE,
          { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
          { kind: 'block-delta', index: '0', delta: 'hel' },
          { kind: 'block-delta', index: '0', delta: 'lo' },
          COMPLETED,
        ])
        expect(resources.inFlight.size).toBe(0)
        expect(await slotFree(resources)).toBe(true)
        expect(server.requests).toHaveLength(1)
      },
    )
  })

  it('reports the response with the identity the upstream gave the request in a header, before any content', async () => {
    await withTransport(
      res => {
        res.setHeader('x-generation-id', 'gen-0042')
        answerSse(res, sseBody(STOP))
      },
      async ({ transport }) => {
        const facts = await collect(
          (await transport.materialize()).start(new AbortController().signal),
        )
        expect(facts).toEqual([{ kind: 'response', request: 'gen-0042' }, COMPLETED])
      },
    )
  })

  it('reports the identity of a refused request too, and none when no header named it', async () => {
    for (const [header, request] of [
      ['gen-0043', 'gen-0043'],
      [null, null],
    ] as const)
      await withTransport(
        res => {
          if (header !== null) res.setHeader('x-generation-id', header)
          res.writeHead(503).end('{"error":"busy"}')
        },
        async ({ transport }) => {
          const facts = await collect(
            (await transport.materialize()).start(new AbortController().signal),
          )
          expect(facts).toEqual([
            { kind: 'response', request },
            failedWith('upstream-unavailable', 'http-503: busy', '503'),
          ])
        },
      )
  })

  it('sends the secret of the route item as the bearer, whatever other items the slot holds', async () => {
    await withTransport(
      res => answerSse(res, sseBody(STOP)),
      async ({ server, transport }) => {
        const arrival = server.nextRequest()
        await collect((await transport.materialize()).start(new AbortController().signal))
        expect((await arrival).headers.authorization).toBe('Bearer route-secret')
      },
      {
        auth: { kind: 'bearer', item: 'token' },
        credential: {
          read: () =>
            new Map([
              ['apiKey', 'other-secret'],
              ['token', 'route-secret'],
            ]),
        },
      },
    )
  })

  it('sends no authorization for a route without a credential item, with an empty slot', async () => {
    await withTransport(
      res => answerSse(res, sseBody(STOP)),
      async ({ server, transport }) => {
        const arrival = server.nextRequest()
        const facts = await collect(
          (await transport.materialize()).start(new AbortController().signal),
        )
        expect(facts.at(-1)).toEqual(COMPLETED)
        expect((await arrival).headers.authorization).toBeUndefined()
      },
      { auth: null, credential: { read: () => new Map() } },
    )
  })

  it('gives the diagnostics of the encoding after the send, before the facts of the response', async () => {
    const [first] = fixedRequest(testRecord()).messages
    if (first === undefined) throw new Error('the test request has a message')
    const diagnostics: readonly ProviderDiagnostic[] = [
      {
        kind: 'replay-omitted',
        message: first.id,
        scope: 'test-provider/other-model',
        format: 'test-v1',
        omittedParts: 2,
        reason: 'scope',
      },
      { kind: 'reasoning-disabled', reason: 'foreign-prefix' },
    ]
    const answers: readonly (readonly [RequestHandler, unknown])[] = [
      [res => answerSse(res, sseBody(TEXT('hi'), STOP)), COMPLETED],
      [
        res => {
          res.writeHead(500)
          res.end()
        },
        failedWith('upstream-unavailable', 'http-500', '500'),
      ],
    ]
    for (const [answer, last] of answers)
      await withTransport(answer, async ({ transport }) => {
        transport.probe.encodeDiagnostics = diagnostics
        const facts = await collect(
          (await transport.materialize()).start(new AbortController().signal),
        )
        expect(facts.slice(0, 2)).toEqual(diagnostics.map(value => ({ kind: 'diagnostic', value })))
        expect(facts.at(-1)).toEqual(last)
      })
  })

  it('keeps the decoder termination last when the decoder gives facts after it', async () => {
    await withTransport(
      res => answerSse(res, sseBody(STOP, TEXT('tail'))),
      async ({ transport }) => {
        const facts = await collect(
          (await transport.materialize()).start(new AbortController().signal),
        )
        expect(facts.at(-1)).toEqual(COMPLETED)
        expect(facts.filter(fact => fact.kind === 'ended')).toHaveLength(1)
      },
    )
  })

  it('fails as upstream-protocol when the body ends without a termination of the decoder', async () => {
    await withTransport(
      res => answerSse(res, sseBody(TEXT('only'))),
      async ({ transport }) => {
        const facts = await collect(
          (await transport.materialize()).start(new AbortController().signal),
        )
        expect(facts.at(-1)).toEqual(failedWith('upstream-protocol', 'no-termination', null))
      },
    )
  })

  it('fails as upstream-protocol when the decoder gives a second termination', async () => {
    await withTransport(
      res => answerSse(res, sseBody(STOP, STOP)),
      async ({ transport }) => {
        const facts = await collect(
          (await transport.materialize()).start(new AbortController().signal),
        )
        expect(facts).toEqual([
          RESPONSE,
          failedWith('upstream-protocol', 'decoder-ended-twice', null),
        ])
      },
    )
  })
})

describe('the end marker', () => {
  async function nextWithin(
    iterator: AsyncIterator<SentFact>,
    ms: number,
  ): Promise<IteratorResult<SentFact> | 'timeout'> {
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<'timeout'>(resolve => {
      timer = setTimeout(() => resolve('timeout'), ms)
    })
    try {
      return await Promise.race([iterator.next(), late])
    } finally {
      clearTimeout(timer)
    }
  }

  async function readAll(stream: AsyncIterable<SentFact>): Promise<(SentFact | 'timeout')[]> {
    const iterator = stream[Symbol.asyncIterator]()
    const seen: (SentFact | 'timeout')[] = []
    for (;;) {
      const step = await nextWithin(iterator, 1_000)
      if (step === 'timeout') {
        seen.push(step)
        return seen
      }
      if (step.done === true) return seen
      seen.push(step.value)
    }
  }

  const LEFT_MS = 1_000
  /** Answers with the marker and nothing after it; the response stays open until `then` ends it. */
  const staysOpen =
    (then: (res: ServerResponse) => void = () => undefined): RequestHandler =>
    res => {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      res.write(sseBody(TEXT('hi'), STOP), () => then(res))
    }

  it('ends the stream at the marker with the decoder termination when the response stays open, and cuts the connection a second later', async () => {
    let answered = 0
    await withTransport(
      staysOpen(() => (answered = performance.now())),
      async ({ server, resources, transport }) => {
        const facts = await readAll(
          (await transport.materialize()).start(new AbortController().signal),
        )
        expect(performance.now() - answered).toBeLessThan(LEFT_MS / 2)
        expect(facts).toEqual([
          RESPONSE,
          { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
          { kind: 'block-delta', index: '0', delta: 'hi' },
          COMPLETED,
        ])
        // What is left of the response still has the connection, and so the seat.
        expect(resources.inFlight.size).toBe(1)
        expect(await slotFree(resources)).toBe(false)
        await expect.poll(() => server.closedSockets(), { timeout: LEFT_MS * 3 }).toBe(1)
        expect(performance.now() - answered).toBeGreaterThan(LEFT_MS * 0.9)
        await expect.poll(() => resources.inFlight.size).toBe(0)
        expect(await slotFree(resources)).toBe(true)
        expect(server.requests).toHaveLength(1)
      },
    )
  })

  it('keeps the connection when the end of the response comes a little after the marker', async () => {
    await withTransport(
      staysOpen(res => setTimeout(() => res.end(': bye\n\n'), 20)),
      async ({ server, resources, transport }) => {
        for (let send = 0; send < 20; send += 1) {
          const cancel = new AbortController()
          const materialized = await transport.materialize()
          expect((await collect(materialized.start(cancel.signal))).at(-1)).toEqual(COMPLETED)
          // The send is over: neither its cancel nor its close is about the connection any more.
          cancel.abort()
          await materialized.close()
          await expect.poll(() => resources.inFlight.size).toBe(0)
        }
        expect(server.requests).toHaveLength(20)
        expect(server.openedSockets()).toBe(1)
        expect(server.closedSockets()).toBe(0)
      },
      { maxConnections: 4 },
    )
  })

  it('cuts the connection at once when more than 64 KiB come after the marker', async () => {
    const endless = (res: ServerResponse): void => {
      while (!res.destroyed && res.write(`: ${'x'.repeat(8_190)}`));
      if (!res.destroyed) res.once('drain', () => endless(res))
    }
    await withTransport(staysOpen(endless), async ({ server, transport }) => {
      const from = performance.now()
      const sent = (await transport.materialize()).start(new AbortController().signal)
      expect((await collect(sent)).at(-1)).toEqual(COMPLETED)
      await expect.poll(() => server.closedSockets()).toBe(1)
      expect(performance.now() - from).toBeLessThan(LEFT_MS * 0.8)
    })
  })

  it('the close of the network does not wait for the rest of a response', async () => {
    await withTransport(staysOpen(), async ({ resources, transport }) => {
      await collect((await transport.materialize()).start(new AbortController().signal))
      expect(resources.inFlight.size).toBe(1)
      const from = performance.now()
      await resources.close()
      expect(resources.inFlight.size).toBe(0)
      expect(performance.now() - from).toBeLessThan(LEFT_MS / 2)
    })
  })

  it('does not decode events after the marker', async () => {
    await withTransport(
      res => {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(sseBody(STOP))
        res.write(`data: ${TEXT('late')}\n\n`)
      },
      async ({ resources, transport }) => {
        const facts = await readAll(
          (await transport.materialize()).start(new AbortController().signal),
        )
        expect(facts).toEqual([RESPONSE, COMPLETED])
        await expect.poll(() => slotFree(resources), { timeout: LEFT_MS * 3 }).toBe(true)
      },
    )
  })

  it('keeps the connection for the next send when the response ends with the marker', async () => {
    await withTransport(
      res => answerSse(res, sseBody(STOP)),
      async ({ server, transport }) => {
        for (let send = 0; send < 2; send += 1)
          expect(
            await collect((await transport.materialize()).start(new AbortController().signal)),
          ).toEqual([RESPONSE, COMPLETED])
        expect(server.requests).toHaveLength(2)
        expect(server.openedSockets()).toBe(1)
      },
    )
  })

  it('discards complete marker suffixes without changing facts or connection reuse', async () => {
    await withTransport(
      res => answerSse(res, `${sseBody(STOP)}data: ${TEXT('late')}\n\ndata: {invalid json\n\n`),
      async ({ server, resources, transport }) => {
        for (let send = 0; send < 2; send += 1) {
          expect(
            await collect((await transport.materialize()).start(new AbortController().signal)),
          ).toEqual([RESPONSE, COMPLETED])
          expect(resources.inFlight.size).toBe(0)
          expect(await slotFree(resources)).toBe(true)
        }
        expect(server.requests).toHaveLength(2)
        expect(server.openedSockets()).toBe(1)
      },
    )
  })
})

describe('the failures after the send', () => {
  it.each([
    [401, 'credential'],
    [403, 'credential'],
    [429, 'upstream-unavailable'],
    [500, 'upstream-unavailable'],
    [503, 'upstream-unavailable'],
    [400, 'input-rejected'],
    [422, 'input-rejected'],
  ])(
    'HTTP %i ends failed as %s with the status (429 marked throttled) and the words of the upstream, without a header, the rest of the body or a key',
    async (status, cause) => {
      await withTransport(
        res => {
          res.writeHead(status, { 'x-upstream-secret': 'header-secret' })
          res.end(
            JSON.stringify({
              error: {
                message: 'refused for key sk-or-v1-0123456789',
                metadata: { other: 'body-secret' },
              },
            }),
          )
        },
        async ({ resources, transport }) => {
          const facts = await collect(
            (await transport.materialize()).start(new AbortController().signal),
          )
          const marks = status === 429 ? ({ throttled: true } as const) : {}
          expect(facts).toEqual([
            RESPONSE,
            failedWith(cause, `http-${status}: refused for key <secret>`, String(status), marks),
          ])
          expect(JSON.stringify(facts)).not.toMatch(/header-secret|body-secret|sk-or/)
          expect(await slotFree(resources)).toBe(true)
        },
      )
    },
  )

  it('a redirect ends failed as upstream-protocol and is not followed', async () => {
    await withTransport(
      res => {
        res.writeHead(302, { location: '/elsewhere' })
        res.end()
      },
      async ({ server, transport }) => {
        const facts = await collect(
          (await transport.materialize()).start(new AbortController().signal),
        )
        expect(facts).toEqual([RESPONSE, failedWith('upstream-protocol', 'http-302', '302')])
        expect(server.requests).toHaveLength(1)
      },
    )
  })

  it('a refused connection ends failed as upstream-unavailable without a status', async () => {
    const server = await startHttpsServer(certificate, () => {})
    const url = new URL(PATH, server.url).href
    await server.close()
    const resources = network(certificate.cert)
    const transport = transportOver(resources, { url })
    try {
      const facts = await collect(
        (await transport.materialize()).start(new AbortController().signal),
      )
      expect(facts).toEqual([
        failedWith('upstream-unavailable', 'connect-failed', null, { unsent: true }),
      ])
      expect(transport.sends()).toBe(1)
    } finally {
      await transport.close()
      await resources.close()
    }
  })

  it('a connection that does not complete in time ends failed as upstream-unavailable', async () => {
    const hole = await startBlackHole()
    const resources = network(certificate.cert)
    const transport = transportOver(resources, {
      url: new URL(PATH, hole.url).href,
      limits: { ...LIMITS, connectTimeoutMs: 200 },
    })
    try {
      const facts = await collect(
        (await transport.materialize()).start(new AbortController().signal),
      )
      expect(facts).toEqual([
        failedWith('upstream-unavailable', 'connect-timeout', null, { unsent: true }),
      ])
    } finally {
      await transport.close()
      await resources.close()
      await hole.close()
    }
  })

  it('a body cut by the other side ends failed as stream-lost after the facts already read', async () => {
    await withTransport(
      res => {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(`data: ${TEXT('part')}\n\n`, () => res.socket?.destroy())
      },
      async ({ resources, transport }) => {
        const facts = await collect(
          (await transport.materialize()).start(new AbortController().signal),
        )
        expect(facts).toEqual([
          RESPONSE,
          { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
          { kind: 'block-delta', index: '0', delta: 'part' },
          failedWith('stream-lost', 'response-body-lost', null),
        ])
        expect(resources.inFlight.size).toBe(0)
      },
    )
  })

  it('an SSE event beyond the frame limit ends failed as upstream-protocol for a decoder that takes no dropped frame', async () => {
    await withTransport(
      res => answerSse(res, sseBody(TEXT('x'.repeat(FRAME_LIMIT)))),
      async ({ resources, transport }) => {
        const facts = await collect(
          (await transport.materialize()).start(new AbortController().signal),
        )
        expect(facts).toEqual([
          RESPONSE,
          failedWith('upstream-protocol', 'sse-event-too-large', null),
        ])
        expect(resources.inFlight.size).toBe(0)
      },
    )
  })

  it('event data that is not JSON ends failed as upstream-protocol', async () => {
    await withTransport(
      res => answerSse(res, sseBody('not json')),
      async ({ transport }) => {
        const facts = await collect(
          (await transport.materialize()).start(new AbortController().signal),
        )
        expect(facts).toEqual([
          RESPONSE,
          failedWith('upstream-protocol', 'frame-invalid-json', null),
        ])
      },
    )
  })

  it('a fault of the decoder ends the stream with that fault', async () => {
    await withTransport(
      res => answerSse(res, sseBody(JSON.stringify({ kind: 'fault' }))),
      async ({ transport }) => {
        const facts = await collect(
          (await transport.materialize()).start(new AbortController().signal),
        )
        expect(facts).toEqual([RESPONSE, failedWith('input-rejected', 'test-fault', null)])
      },
    )
  })
})

describe('stopping a started send', () => {
  const streamForever: RequestHandler = res => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(`data: ${TEXT('first')}\n\n`)
  }

  async function readTwo(iterator: AsyncIterator<SentFact>): Promise<void> {
    expect((await iterator.next()).value).toEqual(RESPONSE)
    expect((await iterator.next()).value).toMatchObject({ kind: 'block-open' })
    expect((await iterator.next()).value).toMatchObject({ kind: 'block-delta' })
  }

  it('a cancel ends the stream interrupted and confirmed, after the physical stop', async () => {
    await withTransport(streamForever, async ({ resources, transport }) => {
      const controller = new AbortController()
      const iterator = (await transport.materialize())
        .start(controller.signal)
        [Symbol.asyncIterator]()
      await readTwo(iterator)
      controller.abort()
      const step = await iterator.next()
      expect(step.value).toEqual(INTERRUPTED)
      expect(resources.inFlight.size).toBe(0)
      expect(await slotFree(resources)).toBe(true)
      expect((await iterator.next()).done).toBe(true)
    })
  })

  it('a cancel after the bytes of the end marker were read keeps the decoder termination', async () => {
    await withTransport(
      res => {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(sseBody(TEXT('hi'), STOP))
      },
      async ({ resources, transport }) => {
        const controller = new AbortController()
        const iterator = (await transport.materialize())
          .start(controller.signal)
          [Symbol.asyncIterator]()
        expect((await iterator.next()).value).toEqual(RESPONSE)
        expect((await iterator.next()).value).toMatchObject({ kind: 'block-open' })
        controller.abort()
        const rest: SentFact[] = []
        for (let step = await iterator.next(); step.done !== true; step = await iterator.next())
          rest.push(step.value)
        expect(rest).toEqual([{ kind: 'block-delta', index: '0', delta: 'hi' }, COMPLETED])
        expect(resources.inFlight.size).toBe(0)
        expect(await slotFree(resources)).toBe(true)
      },
    )
  })

  it('a cancel after a complete marker response starts yielding keeps the decoder termination', async () => {
    await withTransport(
      res => answerSse(res, sseBody(TEXT('hi'), STOP)),
      async ({ resources, transport }) => {
        const controller = new AbortController()
        const iterator = (await transport.materialize())
          .start(controller.signal)
          [Symbol.asyncIterator]()
        expect((await iterator.next()).value).toEqual(RESPONSE)
        expect((await iterator.next()).value).toMatchObject({ kind: 'block-open' })
        controller.abort()
        expect((await iterator.next()).value).toEqual({
          kind: 'block-delta',
          index: '0',
          delta: 'hi',
        })
        expect((await iterator.next()).value).toEqual(COMPLETED)
        expect(resources.inFlight.size).toBe(0)
        expect(await slotFree(resources)).toBe(true)
        expect((await iterator.next()).done).toBe(true)
      },
    )
  })

  it('a cancel during native iterator return keeps the complete marker termination', async () => {
    const entered = Promise.withResolvers<void>()
    const release = Promise.withResolvers<void>()
    const originalIterator = IncomingMessage.prototype.iterator
    const restoreReturns: (() => void)[] = []
    let returnCalls = 0
    const iteratorSpy = vi
      .spyOn(IncomingMessage.prototype, 'iterator')
      .mockImplementation(function (this: IncomingMessage, options) {
        const source = originalIterator.call(this, options)
        if (this.statusCode !== 200) return source
        const originalReturn = source.return
        if (originalReturn === undefined) throw new Error('expected a native iterator return')
        const returnSpy = vi.spyOn(source, 'return').mockImplementation(async value => {
          const step = await originalReturn.call(source, value)
          returnCalls += 1
          expect(this.complete).toBe(true)
          entered.resolve()
          await release.promise
          return step
        })
        restoreReturns.push(() => returnSpy.mockRestore())
        return source
      })
    try {
      await withTransport(
        res => answerSse(res, sseBody(TEXT('hi'), STOP)),
        async ({ resources, transport }) => {
          const controller = new AbortController()
          const facts = collect((await transport.materialize()).start(controller.signal))
          try {
            await Promise.race([
              entered.promise,
              facts.then(() => {
                throw new Error('native iterator return gate was not reached')
              }),
            ])
            expect(returnCalls).toBe(1)
            expect(resources.inFlight.size).toBe(1)
            controller.abort()
            release.resolve()
            expect(await facts).toEqual([
              RESPONSE,
              { kind: 'block-open', index: '0', mode: 'append', content: 'text' },
              { kind: 'block-delta', index: '0', delta: 'hi' },
              COMPLETED,
            ])
            expect(resources.inFlight.size).toBe(0)
            expect(await slotFree(resources)).toBe(true)
          } finally {
            release.resolve()
            await Promise.allSettled([facts])
          }
        },
      )
    } finally {
      release.resolve()
      for (const restore of restoreReturns) restore()
      iteratorSpy.mockRestore()
    }
  })

  it('a cancel before the response ends the stream interrupted and confirmed', async () => {
    await withTransport(
      () => {},
      async ({ server, resources, transport }) => {
        const controller = new AbortController()
        const arrival = server.nextRequest()
        const stream = (await transport.materialize()).start(controller.signal)
        await arrival
        controller.abort()
        expect(await collect(stream)).toEqual([INTERRUPTED])
        expect(resources.inFlight.size).toBe(0)
      },
    )
  })

  it('the close of the materialization stops the exchange and resolves after the physical stop', async () => {
    await withTransport(streamForever, async ({ resources, transport }) => {
      const materialized = await transport.materialize()
      const iterator = materialized.start(new AbortController().signal)[Symbol.asyncIterator]()
      await readTwo(iterator)
      await materialized.close()
      expect(resources.inFlight.size).toBe(0)
      expect(await slotFree(resources)).toBe(true)
      expect((await iterator.next()).value).toEqual(INTERRUPTED)
      await materialized.close()
    })
  })

  it('a reader that ends the stream early stops the exchange', async () => {
    await withTransport(streamForever, async ({ resources, transport }) => {
      const iterator = (await transport.materialize())
        .start(new AbortController().signal)
        [Symbol.asyncIterator]()
      await readTwo(iterator)
      await iterator.return?.()
      expect(resources.inFlight.size).toBe(0)
      expect(await slotFree(resources)).toBe(true)
    })
  })

  it('a reader that ends the stream before its first read stops the exchange', async () => {
    await withTransport(streamForever, async ({ server, resources, transport }) => {
      const arrival = server.nextRequest()
      const iterator = (await transport.materialize())
        .start(new AbortController().signal)
        [Symbol.asyncIterator]()
      await arrival
      await iterator.return?.()
      expect(resources.inFlight.size).toBe(0)
      expect(await slotFree(resources)).toBe(true)
    })
  })

  it('the close of the transport stops the exchange, releases the binding and leaves the network open', async () => {
    await withTransport(streamForever, async ({ resources, transport }) => {
      const iterator = (await transport.materialize())
        .start(new AbortController().signal)
        [Symbol.asyncIterator]()
      await readTwo(iterator)
      await transport.close()
      expect(resources.inFlight.size).toBe(0)
      expect(transport.probe.released).toBe(1)
      expect(resources.closed).toBe(false)
      expect((await iterator.next()).value).toEqual(INTERRUPTED)
    })
  })
})

describe('capacity across real sends', () => {
  function heldFirstAnswer(): { handler: RequestHandler; release: () => void } {
    const first = Promise.withResolvers<void>()
    let seen = 0
    return {
      handler: async res => {
        seen += 1
        if (seen === 1) await first.promise
        answerSse(res, sseBody(STOP))
      },
      release: () => first.resolve(),
    }
  }

  it('a materialize waits while a send holds the only slot, and its start sends at once when it gets the slot', async () => {
    const answer = heldFirstAnswer()
    await withTransport(answer.handler, async ({ server, transport }) => {
      const first = (await transport.materialize()).start(new AbortController().signal)
      expect(transport.sends()).toBe(1)
      const waiting = watch((await transport.prepare()).materialize(new AbortController().signal))
      await settle()
      expect(waiting.done).toBe(false)
      answer.release()
      expect(await collect(first)).toEqual([RESPONSE, COMPLETED])
      await expect.poll(() => waiting.done).toBe(true)
      const second = waiting.value
      if (second === undefined || !('ok' in second) || !('start' in second.ok))
        throw new Error('expected a chat materialization')
      const stream = second.ok.start(new AbortController().signal)
      expect(transport.sends()).toBe(2)
      expect(await collect(stream)).toEqual([RESPONSE, COMPLETED])
      expect(server.requests).toHaveLength(transport.sends())
    })
  })

  it('a cancel ends a materialize that waits behind a send, and leaves no reservation behind', async () => {
    const answer = heldFirstAnswer()
    await withTransport(answer.handler, async ({ resources, transport }) => {
      const first = (await transport.materialize()).start(new AbortController().signal)
      const controller = new AbortController()
      const waiting = (await transport.prepare()).materialize(controller.signal)
      controller.abort()
      expect(await waiting).toEqual({
        failure: {
          kind: 'unavailable',
          dependency: 'connection-capacity',
          diagnostic: 'cancelled',
        },
      })
      answer.release()
      await collect(first)
      expect(await slotFree(resources)).toBe(true)
      expect(transport.sends()).toBe(1)
    })
  })

  it('the close of a materialization before start returns its slot and sends nothing', async () => {
    await withTransport(
      res => answerSse(res, sseBody(STOP)),
      async ({ server, transport }) => {
        const held = await transport.materialize()
        const waiting = (await transport.prepare()).materialize(new AbortController().signal)
        await held.close()
        const next = await waiting
        if (!('ok' in next) || !('start' in next.ok))
          throw new Error('expected a chat materialization')
        expect(await collect(next.ok.start(new AbortController().signal))).toEqual([
          RESPONSE,
          COMPLETED,
        ])
        expect(transport.sends()).toBe(1)
        expect(server.requests).toHaveLength(1)
      },
    )
  })
})
