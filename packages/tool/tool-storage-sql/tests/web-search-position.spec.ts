import { fork } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeToolCallId } from '@omne-harness/tool-contract'
import {
  executeBoundWebSearch,
  searchTargetFingerprint,
  searxngSearchCodec,
} from '@omne-harness/tool-host-local/web'
import { expect, it } from 'vitest'
import { openApp, TENANT_A } from './fixtures/app.ts'

async function receiver() {
  const bodies: string[] = []
  const received = Promise.withResolvers<void>()
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    const body = Buffer.concat(chunks).toString()
    bodies.push(body)
    if (new URLSearchParams(body).get('q') === 'wait-for-kill') {
      received.resolve()
      return
    }
    if (new URLSearchParams(body).get('q') === 'lost') {
      req.socket.destroy()
      return
    }
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ results: [] }))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new TypeError('receiver has no port')
  return {
    url: new URL(`http://127.0.0.1:${address.port}/search`),
    bodies,
    received: received.promise,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

it('acquires one SQL send position across concurrent senders, an acknowledged request with lost response, and database reopen', async () => {
  const a = await receiver(),
    b = await receiver()
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'web-position-')))
  let app = await openApp({ directory, keep: true })
  const basis = 'tenant-A / instance-A / generation-3'
  const send = (id: string, query: string, url = a.url, synchronize = async () => true) => {
    const requested = { query, limit: 1 }
    const released = searchTargetFingerprint(basis, a.url, {}, requested)
    const call = decodeToolCallId(id)
    if ('failure' in call) throw new TypeError('bad fixture call')
    return executeBoundWebSearch(
      {
        store: app.store,
        call: { tenant: TENANT_A, call: call.ok },
        released,
        requested,
        basis,
        synchronize,
        currentTarget: async () => released,
      },
      {
        configuration: {},
        codec: searxngSearchCodec,
        destination: url,
        timeoutMs: 1500,
        allowInsecureHttp: true,
      },
      { query, limit: 1 },
      new AbortController().signal,
    )
  }
  try {
    const call = decodeToolCallId('injected-query')
    if ('failure' in call) throw new Error('bad fixture call')
    const requested = { query: 'approved text', limit: 1 }
    const released = searchTargetFingerprint(basis, a.url, {}, requested)
    const position = {
      store: app.store,
      call: { tenant: TENANT_A, call: call.ok },
      basis,
      released,
      requested,
      currentTarget: async () => released,
      synchronize: async () => true,
    }
    const options = {
      codec: searxngSearchCodec,
      configuration: {},
      destination: a.url,
      timeoutMs: 1000,
      allowInsecureHttp: true,
    }
    for (const substituted of [
      { query: 'another query', limit: 1 },
      { query: requested.query, limit: 2 },
    ])
      expect(
        await executeBoundWebSearch(position, options, substituted, new AbortController().signal),
      ).toMatchObject({ failure: { kind: 'unavailable' } })
    expect(a.bodies).toHaveLength(0)

    expect(await send('route-change', 'first', b.url)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    expect(a.bodies).toHaveLength(0)
    expect(b.bodies).toHaveLength(0)
    const answers = await Promise.all([send('concurrent', 'first'), send('concurrent', 'first')])
    expect(answers).toContainEqual({ ok: [] })
    expect(answers).toContainEqual({ failure: expect.objectContaining({ kind: 'unknown' }) })
    expect(a.bodies).toHaveLength(1)
    expect(await send('after-claim', 'never', a.url, async () => false)).toMatchObject({
      failure: { kind: 'unknown' },
    })
    expect(await send('after-receipt', 'lost')).toMatchObject({ failure: { kind: 'unknown' } })
    expect(a.bodies).toHaveLength(2)
    app.close()
    app = await openApp({ directory, keep: true })
    for (const call of ['concurrent', 'after-claim', 'after-receipt'])
      expect(await send(call, 'replay')).toMatchObject({ failure: { kind: 'unknown' } })
    expect(a.bodies.map(body => new URLSearchParams(body).get('q'))).toEqual(['first', 'lost'])
    expect(b.bodies).toHaveLength(0)
  } finally {
    app.close()
    rmSync(directory, { recursive: true, force: true })
    await Promise.all([a.close(), b.close()])
  }
})

it.each(['before-send', 'after-receipt'])(
  'reopens the original SQL call after a sender process dies %s',
  { timeout: 20_000 },
  async mode => {
    const a = await receiver()
    const b = await receiver()
    const directory = realpathSync(mkdtempSync(join(tmpdir(), 'web-sender-crash-')))
    const sender = fork(
      new URL('./fixtures/search-sender.ts', import.meta.url),
      [directory, a.url.href, mode],
      { execArgv: [], stdio: ['ignore', 'ignore', 'pipe', 'ipc'] },
    )
    let diagnostic = ''
    sender.stderr?.on('data', chunk => {
      diagnostic += String(chunk)
    })
    const exit = once(sender, 'exit')
    try {
      const barrier = mode === 'before-send' ? once(sender, 'message') : a.received
      await Promise.race([
        barrier,
        exit.then(() => {
          throw new Error('sender exited before the crash barrier: ' + diagnostic)
        }),
      ])
      sender.kill('SIGKILL')
      await exit
      expect(a.bodies).toHaveLength(mode === 'before-send' ? 0 : 1)
      const reopened = await openApp({ directory, keep: true })
      try {
        const call = decodeToolCallId('crash-' + mode)
        if ('failure' in call) throw new Error('invalid fixture call')
        const basis = 'accepted-test-target'
        const requested = { query: 'wait-for-kill', limit: 1 }
        const released = searchTargetFingerprint(basis, a.url, {}, requested)
        const position = {
          store: reopened.store,
          call: { tenant: TENANT_A, call: call.ok },
          basis,
          released,
          requested,
          currentTarget: async () => released,
          synchronize: async () => true,
        }
        const options = {
          codec: searxngSearchCodec,
          configuration: {},
          destination: a.url,
          allowInsecureHttp: true,
          timeoutMs: 1000,
        }
        const query = requested
        const signal = new AbortController().signal
        expect(await executeBoundWebSearch(position, options, query, signal)).toMatchObject({
          failure: { kind: 'unknown' },
        })
        expect(
          await executeBoundWebSearch(position, { ...options, destination: b.url }, query, signal),
        ).toMatchObject({ failure: { kind: 'unavailable' } })
        expect(a.bodies).toHaveLength(mode === 'before-send' ? 0 : 1)
        expect(b.bodies).toHaveLength(0)
      } finally {
        reopened.close()
      }
    } finally {
      if (sender.exitCode === null && sender.signalCode === null) {
        sender.kill('SIGKILL')
        await exit
      }
      rmSync(directory, { recursive: true, force: true })
      await Promise.all([a.close(), b.close()])
    }
  },
)
