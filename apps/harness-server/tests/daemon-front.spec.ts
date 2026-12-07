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

describe('the units of a worker that fell', () => {
  const twoSlots = [
    { role: 'worker', slot: 1 },
    { role: 'worker', slot: 2 },
  ] as const
  const send = (url: string, session: string) =>
    fetch(`${url}/api/session/v1/send-input`, {
      method: 'POST',
      body: JSON.stringify({ session }),
    })
  const frontOf = (slots: readonly { role: 'worker'; slot: number }[], up: number[]) => {
    const written: unknown[] = []
    const adopted: [number, string][] = []
    const live = new Set(up)
    const front = new Front({
      stateRoot: root,
      slots,
      live: slot => live.has(slot),
      write: record => written.push(record),
      stderr: () => undefined,
      adopt: (slot, unit) => adopted.push([slot, unit]),
    })
    for (const { slot } of slots)
      front.announced(
        { role: 'worker', slot },
        { announce: 'routes', routes, owner: `worker-${String(slot)}`, maxBytes: 1 << 20 },
      )
    return { front, written, adopted, live }
  }

  it('go back to their own slot once its worker runs again, when a worker says they have work pending', async () => {
    root = sharedRoot()
    await workerAt(root, 1, () => ({ status: 200, text: 'one' }))
    await workerAt(root, 2, () => ({ status: 200, text: 'two' }))
    const { front, written, adopted, live } = frontOf(twoSlots, [1, 2])
    const { url } = await door(front)
    expect((await send(url, 'ses_fell')).status).toBe(200)
    expect((await send(url, 'ses_idle')).status).toBe(200)
    expect(written).toEqual([
      { kind: 'route', unit: '/ses_fell', slot: 1, epoch: 1 },
      { kind: 'route', unit: '/ses_idle', slot: 2, epoch: 2 },
    ])
    live.delete(1)
    front.fell(1)
    front.announced({ role: 'worker', slot: 2 }, { announce: 'unheld', units: ['/ses_fell'] })
    expect(adopted).toEqual([])
    expect(written).toHaveLength(2)
    live.add(1)
    front.reassign()
    expect(adopted).toEqual([[1, '/ses_fell']])
    expect(written.at(-1)).toEqual({ kind: 'route', unit: '/ses_fell', slot: 1, epoch: 3 })
    front.reassign()
    expect(adopted).toEqual([[1, '/ses_fell']])
  })

  it('are left alone while nobody says they have work pending', async () => {
    root = sharedRoot()
    await workerAt(root, 1, () => ({ status: 200, text: 'one' }))
    const { front, written, adopted, live } = frontOf([{ role: 'worker', slot: 1 }], [1])
    const { url } = await door(front)
    expect((await send(url, 'ses_quiet')).status).toBe(200)
    live.delete(1)
    front.fell(1)
    live.add(1)
    front.reassign()
    expect(adopted).toEqual([])
    expect(written).toHaveLength(1)
  })

  it('hold a request at the door until their own worker is back, and send it there', async () => {
    root = sharedRoot()
    const seen: string[] = []
    await workerAt(root, 1, () => (seen.push('one'), { status: 200, text: 'one' }))
    await workerAt(root, 2, () => (seen.push('two'), { status: 200, text: 'two' }))
    const { front, live } = frontOf(twoSlots, [1, 2])
    const { url } = await door(front)
    expect(await (await send(url, 'ses_held')).text()).toBe('one')
    live.delete(1)
    front.fell(1)
    const waiting = send(url, 'ses_held')
    await new Promise(done => setTimeout(done, 500))
    expect(seen).toEqual(['one'])
    live.add(1)
    expect(await (await waiting).text()).toBe('one')
    expect(seen).toEqual(['one', 'one'])
  })

  it('are not adopted once a request placed them', async () => {
    root = sharedRoot()
    await workerAt(root, 1, () => ({ status: 200, text: 'one' }))
    const { front, adopted, live } = frontOf([{ role: 'worker', slot: 1 }], [1])
    const { url } = await door(front)
    for (const session of ['ses_wait', 'ses_asked'])
      expect((await send(url, session)).status).toBe(200)
    live.delete(1)
    front.fell(1)
    front.announced(
      { role: 'worker', slot: 1 },
      { announce: 'unheld', units: ['/ses_wait', '/ses_asked'] },
    )
    expect(adopted).toEqual([])
    live.add(1)
    front.announced({ role: 'worker', slot: 1 }, { announce: 'routes', routes, maxBytes: 1 << 20 })
    expect((await send(url, 'ses_asked')).status).toBe(200)
    front.reassign()
    expect(adopted).toEqual([[1, '/ses_wait']])
  })
})

describe('a unit a worker saw pending work of and does not hold', () => {
  const twoSlots = [
    { role: 'worker', slot: 1 },
    { role: 'worker', slot: 2 },
  ] as const
  const frontOf = () => {
    const written: unknown[] = []
    const adopted: [number, string][] = []
    const front = new Front({
      stateRoot: sharedRoot(),
      slots: twoSlots,
      live: () => true,
      write: record => written.push(record),
      stderr: () => undefined,
      adopt: (slot, unit) => adopted.push([slot, unit]),
    })
    for (const { slot } of twoSlots)
      front.announced(
        { role: 'worker', slot },
        { announce: 'routes', routes, owner: `worker-${String(slot)}`, maxBytes: 1 << 20 },
      )
    return { front, written, adopted }
  }

  it('gets a holder once, and the same word again changes nothing', () => {
    const { front, written, adopted } = frontOf()
    front.announced({ role: 'worker', slot: 2 }, { announce: 'unheld', units: ['t/ses_p', 7] })
    expect(adopted).toEqual([[1, 't/ses_p']])
    expect(written).toEqual([{ kind: 'route', unit: 't/ses_p', slot: 1, epoch: 1 }])
    front.announced({ role: 'worker', slot: 1 }, { announce: 'unheld', units: ['t/ses_p'] })
    expect(adopted).toEqual([[1, 't/ses_p']])
  })

  it('goes to the worker whose the one asked says it is, and that worker is told to claim it', () => {
    const { front, written, adopted } = frontOf()
    front.announced({ role: 'worker', slot: 2 }, { announce: 'unheld', units: ['t/ses_o'] })
    front.heldBy('t/ses_o', 'worker-2')
    expect(written.at(-1)).toEqual({ kind: 'route', unit: 't/ses_o', slot: 2, epoch: 2 })
    expect(adopted).toEqual([
      [1, 't/ses_o'],
      [2, 't/ses_o'],
    ])
    front.heldBy('t/ses_o', 'nobody')
    expect(written).toHaveLength(2)
    expect(adopted).toHaveLength(2)
  })
})
