import { createServer } from 'node:http'
import type { Server } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { Front } from '../src/daemon-front.ts'
import { socketOf } from '../src/daemon-supervision.ts'

const tops: string[] = []
const servers: Server[] = []

function sharedRoot(): string {
  const made = mkdtempSync(join('/tmp', 'daemon-front-'))
  tops.push(made)
  return made
}

afterAll(() => {
  for (const each of servers) each.close()
  for (const each of tops) rmSync(each, { recursive: true, force: true })
})

let root = ''

function workerAt(
  root: string,
  slot: number,
  answer: (body: string) => { status: number; text: string; owner?: string },
) {
  const server = createServer((incoming, outgoing) => {
    let body = ''
    incoming.setEncoding('utf8').on('data', chunk => (body += chunk))
    incoming.once('end', () => {
      const said = answer(body)
      const headers: Record<string, string> = {}
      if (said.owner !== undefined) headers['x-omne-unit-owner'] = said.owner
      outgoing.writeHead(said.status, headers)
      outgoing.end(said.text)
    })
  })
  servers.push(server)
  return new Promise<void>(resolve => {
    server.listen(socketOf(root, { role: 'worker', slot }), resolve)
  })
}

async function door(front: Front): Promise<{ url: string; server: Server; close(): void }> {
  const server = createServer()
  front.serve(server)
  servers.push(server)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0
  return { url: `http://127.0.0.1:${String(port)}`, server, close: () => server.close() }
}

const routes = [{ address: 'session/v1/send-input', field: 'session' }]

describe('the front door when a worker says the unit is not its own', () => {
  it('takes the word of the holding worker and sends the same request there', async () => {
    root = sharedRoot()
    const seen: string[] = []
    await workerAt(root, 1, () => {
      seen.push('one')
      return { status: 409, owner: 'worker-2', text: '' }
    })
    await workerAt(root, 2, () => {
      seen.push('two')
      return { status: 200, text: 'served' }
    })
    const written: unknown[] = []
    const front = new Front({
      stateRoot: root,
      slots: [
        { role: 'worker', slot: 1 },
        { role: 'worker', slot: 2 },
      ],
      live: () => true,
      write: record => written.push(record),
      stderr: () => undefined,
    })
    front.announced(
      { role: 'worker', slot: 1 },
      { announce: 'routes', routes, owner: 'worker-1', maxBytes: 1 << 20 },
    )
    front.announced(
      { role: 'worker', slot: 2 },
      { announce: 'routes', routes, owner: 'worker-2', maxBytes: 1 << 20 },
    )
    const { url } = await door(front)
    const first = await fetch(`${url}/api/session/v1/send-input`, {
      method: 'POST',
      body: JSON.stringify({ session: 'ses_a' }),
    })
    expect(first.status).toBe(200)
    expect(await first.text()).toBe('served')
    expect(seen).toEqual(['one', 'two'])
    const again = await fetch(`${url}/api/session/v1/send-input`, {
      method: 'POST',
      body: JSON.stringify({ session: 'ses_a' }),
    })
    expect(again.status).toBe(200)
    expect(seen).toEqual(['one', 'two', 'two'])
    expect(written).toEqual([
      { kind: 'route', unit: '/ses_a', slot: 1, epoch: 1 },
      { kind: 'route', unit: '/ses_a', slot: 2, epoch: 2 },
    ])
  })

  it('tries the other worker when the one it picked is gone', async () => {
    root = sharedRoot()
    const seen: string[] = []
    await workerAt(root, 2, () => {
      seen.push('two')
      return { status: 200, text: 'served' }
    })
    const front = new Front({
      stateRoot: root,
      slots: [
        { role: 'worker', slot: 1 },
        { role: 'worker', slot: 2 },
      ],
      live: slot => slot === 2,
      write: () => undefined,
      stderr: () => undefined,
    })
    front.announced(
      { role: 'worker', slot: 1 },
      { announce: 'routes', routes, owner: 'worker-1', maxBytes: 1 << 20 },
    )
    front.announced(
      { role: 'worker', slot: 2 },
      { announce: 'routes', routes, owner: 'worker-2', maxBytes: 1 << 20 },
    )
    const { url } = await door(front)
    const answer = await fetch(`${url}/api/session/v1/send-input`, {
      method: 'POST',
      body: JSON.stringify({ session: 'ses_b' }),
    })
    expect(answer.status).toBe(200)
    expect(seen).toEqual(['two'])
  })
})
