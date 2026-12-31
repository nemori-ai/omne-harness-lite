import { createServer } from 'node:http'
import type { IncomingHttpHeaders, Server, ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'
import { Front } from '../src/daemon-front.ts'
import { socketOf } from '../src/daemon-supervision.ts'
import { LAB_SLOT_HEADER, pauseOfHeader, UNIT_PAUSED_HEADER } from '../src/route-request.ts'
import type { UnitPause } from '../src/unit-interruptions.ts'

const ENDED = { pid: 1, code: 1, signal: null } as const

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
  answer: (
    body: string,
    headers: IncomingHttpHeaders,
  ) => { status: number; text: string; owner?: string; unit?: string },
) {
  const server = createServer((incoming, outgoing) => {
    let body = ''
    incoming.setEncoding('utf8').on('data', chunk => (body += chunk))
    incoming.once('end', () => {
      const said = answer(body, incoming.headers)
      const headers: Record<string, string> = {}
      if (said.owner !== undefined) headers['x-omne-unit-owner'] = said.owner
      if (said.unit !== undefined) headers['x-omne-unit'] = said.unit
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

const routes = [{ address: 'session/v2/send-input', field: 'session', commits: true }]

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
    const first = await fetch(`${url}/api/session/v2/send-input`, {
      method: 'POST',
      body: JSON.stringify({ session: 'ses_a' }),
    })
    expect(first.status).toBe(200)
    expect(await first.text()).toBe('served')
    expect(seen).toEqual(['one', 'two'])
    const again = await fetch(`${url}/api/session/v2/send-input`, {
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
    const answer = await fetch(`${url}/api/session/v2/send-input`, {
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
    fetch(`${url}/api/session/v2/send-input`, {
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
    front.fell(1, ENDED)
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
    front.fell(1, ENDED)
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
    front.fell(1, ENDED)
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
    front.fell(1, ENDED)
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

  it('is not handed again to the worker that has it, when that worker names itself', () => {
    const { front, written, adopted } = frontOf()
    front.announced({ role: 'worker', slot: 2 }, { announce: 'unheld', units: ['t/ses_o'] })
    for (let said = 0; said < 5; said += 1) front.heldBy('t/ses_o', 'worker-1')
    expect(written).toEqual([{ kind: 'route', unit: 't/ses_o', slot: 1, epoch: 1 }])
    expect(adopted).toEqual([[1, 't/ses_o']])
  })

  it('is not counted on a fall of the worker told to claim it before that worker said it is at work on it', () => {
    const written: unknown[] = []
    const front = new Front({
      stateRoot: sharedRoot(),
      slots: twoSlots,
      live: () => true,
      write: record => written.push(record),
      stderr: () => undefined,
      pauseAfter: 1,
    })
    front.announced({ role: 'worker', slot: 2 }, { announce: 'unheld', units: ['t/ses_p'] })
    front.fell(1, ENDED)
    expect(written).toEqual([{ kind: 'route', unit: 't/ses_p', slot: 1, epoch: 1 }])
  })
})

describe('a unit that needs a slot whose start is refused', () => {
  const ENOUGH = 1_000

  /** Slot 2 is cold and refuses to start, as a daemon that is stopping does. */
  const frontOf = (answers: (asked: number) => Promise<boolean>) => {
    const status = { of: 'cold' as 'cold' | 'up', asked: 0 }
    const adopted: string[] = []
    const front = new Front({
      stateRoot: sharedRoot(),
      slots: [{ role: 'worker', slot: 2 }],
      live: () => status.of === 'up',
      write: () => undefined,
      stderr: () => undefined,
      status: () => status.of,
      start: () => {
        status.asked += 1
        return status.asked > ENOUGH ? new Promise(() => undefined) : answers(status.asked)
      },
      adopt: (_slot, unit) => void adopted.push(unit),
    })
    return { front, status, adopted }
  }
  const turn = () => new Promise(resolve => setImmediate(resolve))
  const units = ['/ses_a', '/ses_b', '/ses_c']

  it('asks once for each unit and then waits: a refusal is not asked again', async () => {
    const { front, status, adopted } = frontOf(() => Promise.resolve(false))
    front.announced({ role: 'worker', slot: 1 }, { announce: 'unheld', units })
    await turn()
    expect(status.asked).toBe(units.length)
    expect(adopted).toEqual([])
  })

  it('gives the units to the slot once it did start', async () => {
    const { front, status, adopted } = frontOf(async () => {
      status.of = 'up'
      return true
    })
    front.announced({ role: 'worker', slot: 1 }, { announce: 'unheld', units })
    await turn()
    expect([...adopted].sort()).toEqual(units)
  })
})

describe('the front door, case by case', () => {
  const both = [
    { role: 'worker', slot: 1 },
    { role: 'worker', slot: 2 },
  ] as const
  const withRetry = [...routes, { address: 'session/v2/retry-run', field: 'session' }]
  const TENANT = {
    organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
    account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
  }
  const post = (url: string, path: string, body: unknown) =>
    fetch(`${url}/api/${path}`, { method: 'POST', body: JSON.stringify(body) })

  async function standing(
    up: readonly number[],
    told: Readonly<Record<string, unknown>> = {},
    pauseAfter?: number,
  ) {
    root = sharedRoot()
    const seen: string[] = []
    const pauses: (UnitPause | undefined)[] = []
    const written: Record<string, unknown>[] = []
    const said: string[] = []
    for (const slot of up)
      await workerAt(root, slot, (_body, headers) => {
        seen.push(`worker-${String(slot)}`)
        pauses.push(pauseOfHeader(headers[UNIT_PAUSED_HEADER]))
        return { status: 200, text: `served by ${String(slot)}` }
      })
    const live = new Set(up)
    const front = new Front({
      stateRoot: root,
      slots: both,
      live: slot => live.has(slot),
      write: record => written.push(record as Record<string, unknown>),
      stderr: line => said.push(line),
      ...(pauseAfter === undefined ? {} : { pauseAfter }),
    })
    for (const { slot } of both)
      front.announced(
        { role: 'worker', slot },
        {
          announce: 'routes',
          routes: withRetry,
          starts: ['session/v2/create-session'],
          owner: `worker-${String(slot)}`,
          ...told,
        },
      )
    const { url } = await door(front)
    return { front, url, seen, pauses, written, said, live }
  }

  const send = (url: string, session: string) => post(url, 'session/v2/send-input', { session })
  const recorded = (written: readonly Record<string, unknown>[], kind: string) =>
    written.flatMap(record => (record['kind'] === kind ? [record['unit']] : []))
  const paused = (written: readonly Record<string, unknown>[]) => recorded(written, 'unit-paused')
  const pong = (...working: string[]) => ({ control: 'pong', working })
  /** Two units on the first worker, one on the second, and two beats since the door sent anything. */
  async function settled(pauseAfter?: number) {
    const made = await standing([1, 2], {}, pauseAfter)
    for (const session of ['ses_p', 'ses_q', 'ses_idle'])
      expect((await send(made.url, session)).status).toBe(200)
    expect(made.seen).toEqual(['worker-1', 'worker-2', 'worker-1'])
    for (const slot of [1, 2]) for (const _beat of [1, 2]) made.front.beat(slot, pong())
    return made
  }
  const back = (front: Front) =>
    front.announced(
      { role: 'worker', slot: 1 },
      { announce: 'routes', routes: withRetry, owner: 'worker-1' },
    )
  type Made = Awaited<ReturnType<typeof settled>>
  /** The first worker runs again and has its two units back; two beats pass since the door sent it anything. */
  async function returned({ front, url }: Made) {
    back(front)
    for (const session of ['ses_p', 'ses_idle']) expect((await send(url, session)).status).toBe(200)
    for (const _beat of [1, 2]) front.beat(1, pong())
  }
  /** The first worker falls while it said it was at work on the unit, as often as given. */
  async function cutOff(made: Made, times: number, unit = '/ses_p') {
    for (let fall = 0; fall < times; fall += 1) {
      made.front.beat(1, pong(unit))
      made.front.fell(1, ENDED)
      await returned(made)
    }
  }

  it('pauses a unit whose work in hand was cut off three times in a row: its holder is told to write only the outcome', async () => {
    const made = await settled()
    await cutOff(made, 3)
    expect(paused(made.written)).toEqual(['/ses_p'])
    expect(made.written.find(record => record['kind'] === 'unit-paused')).toMatchObject({
      interruptions: 3,
      falls: [1, 2, 3].map(() =>
        expect.objectContaining({ slot: 1, basis: 'busy', judged: false }),
      ),
    })
    expect(made.said.some(line => line.includes('/ses_p') && line.includes('3 times'))).toBe(true)
    made.pauses.length = 0
    expect((await send(made.url, 'ses_p')).status).toBe(200)
    expect((await send(made.url, 'ses_idle')).status).toBe(200)
    expect(made.pauses).toEqual([{ interruptions: 3, traced: null }, undefined])
  })

  it('is normal again once its holder said it was at work on it and then no longer', async () => {
    const made = await settled()
    await cutOff(made, 3)
    made.front.beat(1, pong('/ses_p'))
    made.front.beat(1, pong())
    made.pauses.length = 0
    expect((await send(made.url, 'ses_p')).status).toBe(200)
    expect(made.pauses).toEqual([undefined])
  })

  it('isolates a unit whose holder fell again while it wrote the outcome: the door answers it, and a retry lets one attempt through', async () => {
    const made = await settled()
    await cutOff(made, 3)
    made.front.beat(1, pong('/ses_p'))
    made.front.fell(1, ENDED)
    back(made.front)
    expect(recorded(made.written, 'unit-isolated')).toEqual(['/ses_p'])
    const answered = await send(made.url, 'ses_p')
    expect(answered.status).toBe(503)
    expect(answered.headers.get('content-type')).toBe('application/json')
    expect(await answered.json()).toMatchObject({
      outcome: 'isolated',
      interruptions: 4,
      run: 'unknown',
      last: { slot: 1, basis: 'busy' },
      reason: expect.stringContaining('no process can open this unit now'),
    })
    expect(made.said).toContain('daemon: the unit is isolated; no worker is given it')
    expect((await send(made.url, 'ses_idle')).status).toBe(200)
    made.pauses.length = 0
    expect((await post(made.url, 'session/v2/retry-run', { session: 'ses_p' })).status).toBe(200)
    expect(made.pauses).toEqual([{ interruptions: 4, traced: null }])
  })

  it('a worker that falls while it is at work on nothing counts none of the units it holds, however often', async () => {
    const made = await settled()
    for (let fall = 0; fall < 4; fall += 1) {
      made.front.fell(1, ENDED)
      await returned(made)
    }
    expect(paused(made.written)).toEqual([])
  })

  it('counts only the unit the worker said it was at work on: the idle one beside it is served as before', async () => {
    const made = await settled()
    await cutOff(made, 3)
    made.pauses.length = 0
    expect((await send(made.url, 'ses_idle')).status).toBe(200)
    expect(made.pauses).toEqual([undefined])
  })

  it('counts only the unit the fall is traced to, with the first line of its error', async () => {
    const made = await settled()
    for (let fall = 0; fall < 3; fall += 1) {
      made.front.beat(1, pong('/ses_p', '/ses_idle'))
      made.front.fell(1, ENDED, { unit: '/ses_idle', error: 'RangeError: deep\n    at x' })
      await returned(made)
    }
    expect(paused(made.written)).toEqual(['/ses_idle'])
    made.pauses.length = 0
    expect((await send(made.url, 'ses_idle')).status).toBe(200)
    expect(made.pauses).toEqual([{ interruptions: 3, traced: 'RangeError: deep' }])
  })

  it('does not count a unit the door had just sent a request of when the worker had not said it was at work on it', async () => {
    const made = await settled(1)
    expect((await send(made.url, 'ses_p')).status).toBe(200)
    made.front.fell(1, ENDED)
    expect(paused(made.written)).toEqual([])
  })

  it('counts a fall once even where the door saw the worker gone before its end was told', async () => {
    const made = await settled()
    const { front, url, live } = made
    for (let fall = 0; fall < 3; fall += 1) {
      front.beat(1, pong('/ses_p'))
      live.delete(1)
      const reached = made.seen.length
      const held = send(url, 'ses_idle')
      await new Promise(resolve => setTimeout(resolve, 20))
      expect(made.seen).toHaveLength(reached)
      front.fell(1, ENDED)
      live.add(1)
      back(front)
      expect((await held).status).toBe(200)
      expect(made.seen.at(-1)).toBe('worker-1')
      if (fall < 2) await returned(made)
    }
    expect(paused(made.written)).toEqual(['/ses_p'])
  })

  it('counts no unit when the worker said only that it was at work on more than it can tell', async () => {
    const made = await settled(1)
    made.front.beat(1, { control: 'pong', working: ['/ses_p'], more: true })
    made.front.fell(1, ENDED)
    expect(paused(made.written)).toEqual([])
  })

  it('starts over for a unit whose holder finished its work between two falls', async () => {
    const made = await settled(2)
    await cutOff(made, 1)
    made.front.beat(1, pong('/ses_p'))
    made.front.beat(1, pong())
    await cutOff(made, 1)
    expect(paused(made.written)).toEqual([])
    await cutOff(made, 1)
    expect(paused(made.written)).toEqual(['/ses_p'])
  })

  it('keeps the count of a unit not counted on the last fall until its new holder said it took it up', async () => {
    const made = await settled(2)
    await cutOff(made, 1)
    made.front.beat(1, pong('/ses_p', '/ses_idle'))
    made.front.fell(1, ENDED, { unit: '/ses_idle', error: 'Error: elsewhere' })
    back(made.front)
    expect((await send(made.url, 'ses_p')).status).toBe(200)
    made.front.beat(1, pong())
    await cutOff(made, 1)
    expect(paused(made.written)).toEqual(['/ses_p'])
  })

  it('starts over for a unit whose holder finished its work, also when a request of it came between', async () => {
    const made = await settled(2)
    await cutOff(made, 1)
    made.front.beat(1, pong('/ses_p'))
    expect((await send(made.url, 'ses_p')).status).toBe(200)
    made.front.beat(1, pong())
    await cutOff(made, 1)
    expect(paused(made.written)).toEqual([])
  })

  it('starts over only on a beat of the holder: another worker at work on nothing does not end the count', async () => {
    const made = await settled(2)
    await cutOff(made, 1)
    made.front.beat(1, pong('/ses_p'))
    made.front.beat(2, pong())
    await cutOff(made, 1)
    expect(paused(made.written)).toEqual(['/ses_p'])
  })

  it('counts a unit on the fall after the beat that named it, and not again on a later fall with no beat between', async () => {
    const made = await settled(2)
    made.front.beat(1, pong('/ses_p'))
    made.front.fell(1, ENDED)
    back(made.front)
    made.front.fell(1, ENDED)
    expect(paused(made.written)).toEqual([])
  })

  it('keeps the count of a unit adopted after a fall it was not counted on, until its holder says it took it up', async () => {
    const made = await settled(2)
    await cutOff(made, 1)
    made.front.beat(1, pong('/ses_p', '/ses_idle'))
    made.front.fell(1, ENDED, { unit: '/ses_idle', error: 'Error: elsewhere' })
    back(made.front)
    made.front.announced({ role: 'worker', slot: 2 }, { announce: 'unheld', units: ['/ses_p'] })
    made.front.reassign()
    made.front.beat(1, pong())
    await cutOff(made, 1)
    expect(paused(made.written)).toEqual(['/ses_p'])
  })

  it('says only the fall the heartbeat judged was judged: the next fall is not', async () => {
    const made = await settled(2)
    made.front.beat(1, pong('/ses_p'))
    made.front.judged(1)
    made.front.fell(1, { pid: 7, code: null, signal: 'SIGKILL' })
    back(made.front)
    made.front.beat(1, pong('/ses_p'))
    made.front.fell(1, { pid: 8, code: 1, signal: null })
    expect(made.written.find(record => record['kind'] === 'unit-paused')).toMatchObject({
      falls: [
        { pid: 7, judged: true },
        { pid: 8, judged: false },
      ],
    })
  })

  it('says a fall was the one the heartbeat judged', async () => {
    const made = await settled(1)
    made.front.beat(1, pong('/ses_p'))
    made.front.judged(1)
    made.front.fell(1, { pid: 7, code: null, signal: 'SIGKILL' })
    expect(made.written.find(record => record['kind'] === 'unit-paused')).toMatchObject({
      falls: [{ slot: 1, pid: 7, signal: 'SIGKILL', judged: true, basis: 'busy' }],
    })
  })

  it('sends a request that names no unit to the live workers in turn', async () => {
    const { url, seen } = await standing([1, 2])
    for (let asked = 0; asked < 4; asked += 1)
      expect((await post(url, 'other/v1/anything', { any: asked })).status).toBe(200)
    expect(seen).toEqual(['worker-2', 'worker-1', 'worker-2', 'worker-1'])
  })

  it('sends the requests of one tenant that name no session to one worker, so the tenant is read where it was just written', async () => {
    const { url, seen } = await standing([1, 2])
    const tenantText = JSON.stringify(TENANT)
    for (let asked = 0; asked < 3; asked += 1) {
      const headers = { 'omne-acting-tenant': tenantText }
      const sent = await fetch(`${url}/api/other/v1/anything`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ any: asked }),
      })
      expect(sent.status).toBe(200)
      expect((await post(url, 'other/v1/anything', { tenant: TENANT, any: asked })).status).toBe(
        200,
      )
    }
    expect(new Set(seen).size).toBe(1)
    expect(seen).toHaveLength(6)
  })

  it('sends a call that starts a session to the workers in turn, tenant or not, so new sessions spread; another call of the same protocol goes to its tenant', async () => {
    const { url, seen } = await standing([1, 2])
    for (let asked = 0; asked < 4; asked += 1)
      expect((await post(url, 'session/v2/create-session', { tenant: TENANT })).status).toBe(200)
    expect(seen).toEqual(['worker-2', 'worker-1', 'worker-2', 'worker-1'])
    for (let asked = 0; asked < 2; asked += 1)
      expect((await post(url, 'session/v2/list-sessions', { tenant: TENANT })).status).toBe(200)
    expect(seen[4]).toBe(seen[5])
  })

  it('sends the requests of a tenant whose worker is not running to one that runs', async () => {
    const { url, seen } = await standing([2])
    for (let asked = 0; asked < 2; asked += 1)
      expect((await post(url, 'other/v1/anything', { tenant: TENANT, any: asked })).status).toBe(
        200,
      )
    expect(seen).toEqual(['worker-2', 'worker-2'])
  })

  it('sends a request that names no unit only to a worker that runs', async () => {
    const { url, seen } = await standing([2])
    for (let asked = 0; asked < 3; asked += 1)
      expect((await post(url, 'other/v1/anything', { any: asked })).status).toBe(200)
    expect(seen).toEqual(['worker-2', 'worker-2', 'worker-2'])
  })

  it('answers 503 and says so when no worker runs', async () => {
    const { url, said } = await standing([])
    expect((await post(url, 'other/v1/anything', {})).status).toBe(503)
    expect(said).toEqual(['daemon: no worker takes this request'])
  })

  it('answers 502 and says so when the worker it sent to does not answer', async () => {
    const { url, said, live } = await standing([])
    live.add(1)
    expect((await post(url, 'session/v2/send-input', { session: 'ses_x' })).status).toBe(502)
    expect(said).toEqual(['daemon: the worker did not answer'])
  })

  it('refuses a body over the cap before any worker sees it, and takes the largest cap a worker told', async () => {
    const { front, url, seen } = await standing([1, 2])
    const over = 'x'.repeat((1 << 20) + 1)
    expect((await post(url, 'other/v1/anything', { over })).status).toBe(413)
    expect(seen).toEqual([])
    for (const maxBytes of [3 << 20, 2 << 20, -1, 1.5, 'much'])
      front.announced({ role: 'worker', slot: 1 }, { announce: 'routes', routes, maxBytes })
    expect((await post(url, 'other/v1/anything', { over })).status).toBe(200)
    expect((await post(url, 'other/v1/anything', { over: over.repeat(3) })).status).toBe(413)
  })

  it('takes routes only from a worker, and only the entries that name a field', async () => {
    const { front, url, written } = await standing([1, 2])
    const other = [{ address: 'other/v1/anything', field: 'session', tenantField: 'tenant' }]
    front.announced({ role: 'storage' }, { announce: 'routes', routes: other })
    front.announced({ role: 'worker' }, { announce: 'routes', routes: other })
    front.announced({ role: 'worker', slot: 2 }, { announce: 'routes', routes: 'none' })
    front.announced({ role: 'worker', slot: 2 }, { announce: 'else', routes: other })
    await post(url, 'other/v1/anything', {
      session: 'ses_r',
      tenant: TENANT,
    })
    expect(written).toEqual([])
    const mixed = [null, 'text', { address: 'other/v1/nothing' }, ...other]
    front.announced({ role: 'worker', slot: 2 }, { announce: 'routes', routes: mixed })
    await post(url, 'other/v1/nothing', { session: 'ses_r' })
    expect(written).toEqual([])
    await post(url, 'other/v1/anything', {
      session: 'ses_r',
      tenant: TENANT,
    })
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({ kind: 'route', slot: 1, epoch: 1 })
    expect(String(written[0]?.['unit'])).toMatch(/\/ses_r$/)
    expect(String(written[0]?.['unit'])).not.toBe('/ses_r')
  })
})

describe('the front door and the calls of a tenant that name no session', () => {
  const three = [
    { role: 'worker', slot: 1 },
    { role: 'worker', slot: 2 },
    { role: 'worker', slot: 3 },
  ] as const
  const tenantOf = (account: string) => ({
    organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
    account,
  })
  const T1 = tenantOf('acc_znvan1y6t8hz4rr91pmkan1cx4')
  const T2 = tenantOf('acc_1agv4vfym4e07zx6k6nt7md0nr')
  const routes = [{ address: 'session/v2/send-input', field: 'session' }]
  const call = (url: string, tenant: object, headers: Record<string, string> = {}) =>
    fetch(`${url}/api/settings/v1/read`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ tenant }),
    })
  const send = (url: string, session: string) =>
    fetch(`${url}/api/session/v2/send-input`, { method: 'POST', body: JSON.stringify({ session }) })

  /** Workers that gate tenant calls the way the unit gate does: the ledger names one holder per tenant, a worker that is
   *  not it answers 409 with the holder, and takes the tenant only when nobody holds it, or when it is told the owner is
   *  gone and the ledger sees no connection of that owner. */
  async function gated(
    up: readonly number[],
    options: Readonly<{
      pauseAfter?: number
      returning?: Readonly<{ everyMs: number; withinMs: number }>
    }> = {},
    ring = false,
  ) {
    root = sharedRoot()
    const seen: string[] = []
    const said: string[] = []
    const written: Record<string, unknown>[] = []
    const ledger = new Map<string, string>()
    const connected = new Set(three.map(({ slot }) => `worker-${String(slot)}`))
    const away = { ledger: false, denied: false }
    for (const { slot } of three)
      await workerAt(root, slot, (body, headers) => {
        const name = `worker-${String(slot)}`
        const asked = JSON.parse(body) as { tenant?: { account: string }; session?: string }
        const gone = headers['x-omne-unit-owner-gone'] === undefined ? '' : ':gone'
        seen.push(`${name}:${asked.tenant?.account.slice(-4) ?? asked.session ?? ''}${gone}`)
        if (asked.tenant === undefined) return { status: 200, text: `served by ${name}` }
        if (away.denied) return { status: 403, text: '' }
        if (away.ledger) return { status: 503, unit: 'storage_service_gone', text: '' }
        if (ring) return { status: 409, owner: `worker-${String((slot % 3) + 1)}`, text: '' }
        const kept = ledger.get(asked.tenant.account)
        const takes = kept === undefined || (gone !== '' && !connected.has(kept))
        const holder = takes ? name : kept
        ledger.set(asked.tenant.account, holder)
        return holder === name
          ? { status: 200, text: `served by ${name}` }
          : { status: 409, owner: holder, text: '' }
      })
    const live = new Set(up)
    const front = new Front({
      stateRoot: root,
      slots: three,
      live: slot => live.has(slot),
      write: record => written.push(record as Record<string, unknown>),
      stderr: line => said.push(line),
      ...options,
    })
    const tell = (slot: number): void =>
      front.announced(
        { role: 'worker', slot },
        { announce: 'routes', routes, starts: [], owner: `worker-${String(slot)}` },
      )
    for (const { slot } of three) tell(slot)
    const { url } = await door(front)
    return { front, url, seen, said, written, ledger, connected, away, live, tell }
  }
  const servedBy = async (answer: Promise<Response>): Promise<number> => {
    const got = await answer
    expect(got.status).toBe(200)
    return Number((await got.text()).slice(-1))
  }
  const other = (...taken: number[]): number => [1, 2, 3].find(slot => !taken.includes(slot)) ?? 0

  it('learns the holder from the worker that is not it, and sends the next call of the tenant straight there', async () => {
    const { url, seen, ledger } = await gated([1, 2, 3])
    const first = await servedBy(call(url, T1))
    seen.length = 0
    const holder = other(first)
    ledger.set(T1.account, `worker-${String(holder)}`)
    expect(await servedBy(call(url, T1))).toBe(holder)
    expect(seen).toEqual([`worker-${String(first)}:1cx4`, `worker-${String(holder)}:1cx4`])
    seen.length = 0
    expect(await servedBy(call(url, T1))).toBe(holder)
    expect(seen).toEqual([`worker-${String(holder)}:1cx4`])
  })

  it('sends the next call of a tenant straight to the worker that answered its last one', async () => {
    const { url, seen } = await gated([1, 2, 3])
    const holder = await servedBy(call(url, T1))
    seen.length = 0
    for (let asked = 0; asked < 4; asked += 1) expect(await servedBy(call(url, T1))).toBe(holder)
    expect(seen).toEqual(Array.from({ length: 4 }, () => `worker-${String(holder)}:1cx4`))
  })

  it('sends the first call of each tenant to the workers in turn: where a tenant goes is learned, not worked out from its name', async () => {
    const { url } = await gated([1, 2, 3])
    const tenants = [1, 2, 3, 4, 5, 6].map(n => tenantOf(`acc_${'0'.repeat(25)}${String(n)}`))
    const first: number[] = []
    for (const tenant of tenants) first.push(await servedBy(call(url, tenant)))
    expect(new Set(first.slice(0, 3)).size).toBe(3)
    expect(first.slice(3)).toEqual(first.slice(0, 3))
  })

  it('forgets only the hints that name the slot that fell: the tenant of another slot goes on where it was', async () => {
    const { front, url, seen, ledger, connected, live } = await gated([1, 2, 3])
    ledger.set(T1.account, 'worker-1')
    ledger.set(T2.account, 'worker-2')
    expect(await servedBy(call(url, T1))).toBe(1)
    expect(await servedBy(call(url, T2))).toBe(2)
    live.delete(1)
    front.fell(1, ENDED)
    connected.delete('worker-1')
    seen.length = 0
    expect(await servedBy(call(url, T2))).toBe(2)
    expect(seen).toEqual(['worker-2:d0nr'])
    expect([2, 3]).toContain(await servedBy(call(url, T1)))
    expect(seen.filter(each => each.startsWith('worker-1'))).toEqual([])
  })

  it('never pauses a tenant, however often the slot that holds it falls, and still pauses the session that fell with it', async () => {
    const { front, url, written, ledger, tell } = await gated([1, 2, 3], { pauseAfter: 3 })
    expect((await send(url, 'ses_cut')).status).toBe(200)
    const holder = Number(String(written.find(record => record['kind'] === 'route')?.['slot']))
    ledger.set(T1.account, `worker-${String(holder)}`)
    for (let fall = 0; fall < 3; fall += 1) {
      expect(await servedBy(call(url, T1))).toBe(holder)
      if (fall > 0) expect((await send(url, 'ses_cut')).status).toBe(200)
      front.beat(holder, { control: 'pong', working: ['/ses_cut'] })
      front.fell(holder, ENDED)
      tell(holder)
    }
    expect(
      written.flatMap(record => (record['kind'] === 'unit-paused' ? [record['unit']] : [])),
    ).toEqual(['/ses_cut'])
    const again = await call(url, T1)
    expect(again.status).toBe(200)
    expect(await again.text()).not.toContain('paused')
  })

  it('does not wait for the slot that held a tenant to come back: a worker that runs is told the owner is gone, takes the tenant, and the next call goes straight to it', async () => {
    const { front, url, seen, connected, live } = await gated([1, 2, 3], {
      returning: { everyMs: 5000, withinMs: 30_000 },
    })
    const holder = await servedBy(call(url, T1))
    live.delete(holder)
    front.fell(holder, ENDED)
    connected.delete(`worker-${String(holder)}`)
    seen.length = 0
    const began = Date.now()
    const next = await servedBy(call(url, T1))
    expect(next).not.toBe(holder)
    expect(Date.now() - began).toBeLessThan(1000)
    expect(seen.filter(each => each.startsWith(`worker-${String(holder)}`))).toEqual([])
    expect(seen.filter(each => each.endsWith(':gone'))).toEqual([
      `worker-${String(next)}:1cx4:gone`,
    ])
    expect(seen.at(-1)).toBe(`worker-${String(next)}:1cx4:gone`)
    seen.length = 0
    expect(await servedBy(call(url, T1))).toBe(next)
    expect(seen).toEqual([`worker-${String(next)}:1cx4`])
  })

  it('drops the word that an owner is gone when a client sends it: only the daemon says so', async () => {
    const { url, seen, ledger, connected } = await gated([1, 2, 3])
    ledger.set(T1.account, 'worker-3')
    connected.delete('worker-3')
    expect(await servedBy(call(url, T1, { 'x-omne-unit-owner-gone': '1' }))).toBe(3)
    expect(seen.filter(each => each.endsWith(':gone'))).toEqual([])
  })

  it('asks again after a beat while the ledger still sees the owner that does not run, and serves once a worker could take the tenant', async () => {
    const { url, seen, said, ledger, connected } = await gated([1, 2], {
      returning: { everyMs: 20, withinMs: 2000 },
    })
    ledger.set(T1.account, 'worker-3')
    const waiting = servedBy(call(url, T1))
    await vi.waitFor(() => expect(seen.length).toBeGreaterThanOrEqual(4))
    expect(seen.slice(1).every(each => each.endsWith(':gone'))).toBe(true)
    connected.delete('worker-3')
    expect([1, 2]).toContain(await waiting)
    expect(said.some(line => line.includes('worker-3'))).toBe(true)
    expect(seen.filter(each => each.startsWith('worker-3'))).toEqual([])
  })

  it('answers 503 when no worker that runs comes to hold the tenant within the wait', async () => {
    const { url, seen, ledger } = await gated([1, 2], { returning: { everyMs: 10, withinMs: 60 } })
    ledger.set(T1.account, 'worker-3')
    expect((await call(url, T1)).status).toBe(503)
    expect(seen).toHaveLength(8)
    expect(seen.slice(1).every(each => each.endsWith(':gone'))).toBe(true)
  })

  it('follows the holder twice at most, then hands the answer of the last worker on', async () => {
    const { url, seen } = await gated([1, 2, 3], {}, true)
    const got = await call(url, T1)
    expect(got.status).toBe(409)
    expect(got.headers.get('x-omne-unit-owner')).toMatch(/^worker-[123]$/u)
    expect(seen).toHaveLength(3)
    expect(new Set(seen).size).toBe(3)
    const last = seen.at(-1)
    seen.length = 0
    await call(url, T1)
    expect(seen[0]).not.toBe(last)
  })

  it('learns nothing from a worker that could not ask the ledger: the next call of the tenant goes to the next worker in turn', async () => {
    const { url, seen, away } = await gated([1, 2, 3])
    away.ledger = true
    const first = await call(url, T1)
    expect([first.status, first.headers.get('x-omne-unit')]).toEqual([503, 'storage_service_gone'])
    await call(url, T1)
    expect(seen).toHaveLength(2)
    expect(seen[1]).not.toBe(seen[0])
  })

  it('learns nothing from an answer that is no success: a call a worker refused teaches the door nothing of where the tenant is', async () => {
    const { url, seen, away } = await gated([1, 2, 3])
    away.denied = true
    expect((await call(url, T1)).status).toBe(403)
    away.denied = false
    await call(url, T1)
    expect(seen).toHaveLength(2)
    expect(seen[1]).not.toBe(seen[0])
  })
})

describe('a request that names the slot it goes to', () => {
  const three = [1, 2, 3].map(slot => ({ role: 'worker' as const, slot }))

  async function placed(
    options: Readonly<{ named?: true; down?: readonly number[]; elsewhere?: string }> = {},
  ) {
    root = sharedRoot()
    const seen: string[] = []
    const carried: (string | string[] | undefined)[] = []
    for (const { slot } of three)
      await workerAt(root, slot, (_body, headers) => {
        seen.push(`worker-${String(slot)}`)
        carried.push(headers[LAB_SLOT_HEADER])
        const holder = options.elsewhere
        return holder !== undefined && holder !== `worker-${String(slot)}`
          ? { status: 409, owner: holder, text: '' }
          : { status: 200, text: `served by ${String(slot)}` }
      })
    const down = new Set(options.down ?? [])
    const front = new Front({
      stateRoot: root,
      slots: three,
      live: slot => !down.has(slot),
      write: () => undefined,
      stderr: () => undefined,
      ...(options.named === true ? { named: true } : {}),
    })
    for (const { slot } of three)
      front.announced(
        { role: 'worker', slot },
        { announce: 'routes', routes, owner: `worker-${String(slot)}`, maxBytes: 1 << 20 },
      )
    const { url } = await door(front)
    const ask = (path: string, body: unknown, slot?: string) =>
      fetch(`${url}/api/${path}`, {
        method: 'POST',
        headers: slot === undefined ? {} : { [LAB_SLOT_HEADER]: slot },
        body: JSON.stringify(body),
      })
    return { ask, seen, carried }
  }

  it('goes there in a lab assembly, whatever the turn, and the worker does not see the naming', async () => {
    const { ask, seen, carried } = await placed({ named: true })
    for (const slot of ['3', '3', '1', '2', '2'])
      expect(await (await ask('other/v1/anything', {}, slot)).text()).toBe(`served by ${slot}`)
    expect(seen).toEqual(['worker-3', 'worker-3', 'worker-1', 'worker-2', 'worker-2'])
    expect(carried).toEqual([undefined, undefined, undefined, undefined, undefined])
  })

  it('goes there in a lab assembly also when it names a unit the table would give to another slot', async () => {
    const { ask, seen } = await placed({ named: true })
    expect((await ask('session/v2/send-input', { session: 'ses_p' }, '3')).status).toBe(200)
    expect(seen).toEqual(['worker-3'])
  })

  it('follows the holder in a lab assembly when the worker it names says the unit is another one: the naming holds for the first try only', async () => {
    const { ask, seen } = await placed({ named: true, elsewhere: 'worker-2' })
    const got = await ask('session/v2/send-input', { session: 'ses_p' }, '3')
    expect([got.status, await got.text()]).toEqual([200, 'served by 2'])
    expect(seen).toEqual(['worker-3', 'worker-2'])
  })

  it('is answered 503 in a lab assembly when the slot it names does not run or is no slot, and no worker sees it', async () => {
    const { ask, seen } = await placed({ named: true, down: [2] })
    for (const slot of ['2', '4', '0', 'one', '1.5', ''])
      expect((await ask('other/v1/anything', {}, slot)).status, slot).toBe(503)
    expect(seen).toEqual([])
  })

  it('is routed in a lab assembly as before when it names no slot', async () => {
    const { ask, seen } = await placed({ named: true })
    for (let asked = 0; asked < 3; asked += 1)
      expect((await ask('other/v1/anything', {})).status).toBe(200)
    expect(seen).toEqual(['worker-2', 'worker-3', 'worker-1'])
  })

  it('is routed outside a lab assembly as if it named nothing, and no worker sees the naming', async () => {
    const { ask, seen, carried } = await placed()
    for (let asked = 0; asked < 3; asked += 1)
      expect((await ask('other/v1/anything', {}, '3')).status).toBe(200)
    expect(seen).toEqual(['worker-2', 'worker-3', 'worker-1'])
    expect(carried).toEqual([undefined, undefined, undefined])
  })
})

describe('slots that start as the door needs them', () => {
  const three = [1, 2, 3].map(slot => ({ role: 'worker' as const, slot }))

  async function cold(busyAt: number, saysOwner: Readonly<Record<number, string>> = {}) {
    root = sharedRoot()
    const seen: string[] = []
    for (const { slot } of three)
      await workerAt(root, slot, () => {
        seen.push(`worker-${String(slot)}`)
        const owner = saysOwner[slot]
        if (owner !== undefined) return { status: 409, owner, text: '' }
        return { status: 200, text: `served by ${String(slot)}` }
      })
    const up = new Set([1])
    const started: number[] = []
    const front = new Front({
      stateRoot: root,
      slots: three,
      live: slot => up.has(slot),
      write: () => undefined,
      stderr: () => undefined,
      named: true,
      busyAt,
      status: slot => (up.has(slot) ? 'up' : started.includes(slot) ? 'starting' : 'cold'),
      start: async slot => {
        if (!started.includes(slot)) started.push(slot)
        await new Promise(done => setTimeout(done, 20))
        up.add(slot)
        return true
      },
    })
    front.announced(
      { role: 'worker', slot: 1 },
      { announce: 'routes', routes, owner: 'worker-1', maxBytes: 1 << 20 },
    )
    const { url } = await door(front)
    const send = (session: string, slot?: string) =>
      fetch(`${url}/api/session/v2/send-input`, {
        method: 'POST',
        headers: slot === undefined ? {} : { [LAB_SLOT_HEADER]: slot },
        body: JSON.stringify({ session }),
      }).then(answer => answer.text())
    return { front, send, seen, started }
  }

  it('starts a cold slot for a free unit once the running one is busy, and the call waits for it there', async () => {
    const { send, started } = await cold(1)
    expect(await send('ses_a')).toBe('served by 1')
    expect(await send('ses_b')).toBe('served by 2')
    expect(started).toEqual([2])
    expect(await send('ses_a')).toBe('served by 1')
  })

  it('starts the slot a request names, and the slot a worker wanted to reach', async () => {
    const { front, send, started } = await cold(Infinity)
    expect(await send('ses_a', '3')).toBe('served by 3')
    front.announced({ role: 'worker', slot: 1 }, { announce: 'wanted', owners: ['worker-2'] })
    await new Promise(done => setTimeout(done, 50))
    expect(started).toEqual([3, 2])
  })

  it('sends a pending unit whose ledger owner has not started again back to that slot, which it starts', async () => {
    const { front, started } = await cold(Infinity)
    front.announced(
      { role: 'worker', slot: 1 },
      { announce: 'unheld', units: ['/ses_h'], owners: { '/ses_h': 'worker-3' } },
    )
    await new Promise(done => setTimeout(done, 80))
    expect(started).toEqual([3])
  })

  it('starts the cold slot a worker says holds a unit, instead of handing it there unstarted', async () => {
    const { front, send, started } = await cold(Infinity)
    expect(await send('ses_x')).toBe('served by 1')
    front.heldBy('/ses_x', 'worker-2')
    await new Promise(done => setTimeout(done, 80))
    expect(started).toEqual([2])
  })

  it('waits for the slot a worker says holds the unit when that slot is on its way, and serves the call there', async () => {
    const { front, send, seen, started } = await cold(Infinity, { 1: 'worker-3' })
    front.announced({ role: 'worker', slot: 1 }, { announce: 'wanted', owners: ['worker-3'] })
    expect(await send('ses_w')).toBe('served by 3')
    expect(started).toEqual([3])
    expect(seen).toEqual(['worker-1', 'worker-3'])
  })

  it('places a unit its worker let go by the load of that moment', async () => {
    const { front, send, started } = await cold(1)
    expect(await send('ses_a')).toBe('served by 1')
    front.announced({ role: 'worker', slot: 1 }, { announce: 'released', units: ['/ses_a'] })
    expect(await send('ses_b')).toBe('served by 1')
    expect(started).toEqual([])
  })

  it('closes a client stream when the worker dies mid-stream, so the client sees the drop and can reconnect', async () => {
    root = sharedRoot()
    let drop: (() => void) | undefined
    const worker = createServer((_incoming, outgoing) => {
      outgoing.writeHead(200, { 'content-type': 'text/event-stream' })
      outgoing.write('data: {"kind":"frame","frame":1}\n\n')
      drop = () => outgoing.socket?.destroy()
    })
    servers.push(worker)
    await new Promise<void>(resolve =>
      worker.listen(socketOf(root, { role: 'worker', slot: 1 }), resolve),
    )
    const front = new Front({
      stateRoot: root,
      slots: [{ role: 'worker', slot: 1 }],
      live: () => true,
      write: () => undefined,
      stderr: () => undefined,
    })
    const { url } = await door(front)
    const response = await fetch(`${url}/api/session/v2/observe-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })
    expect(response.status).toBe(200)
    const reader = response.body!.getReader()
    const first = await reader.read()
    expect(first.done).toBe(false)
    drop?.()
    const afterDrop = await Promise.race([
      reader.read().then(
        step => (step.done ? 'ended' : 'chunk'),
        () => 'dropped',
      ),
      new Promise<string>(resolve => setTimeout(() => resolve('hung'), 1000)),
    ])
    expect(afterDrop).toBe('dropped')
  })
})

describe('the front door when the worker of a unit at rest is full', () => {
  const ROUTES = [
    { address: 'session/v2/send-input', field: 'session', commits: true },
    { address: 'session/v2/read-history', field: 'session', commits: false },
  ]
  /** Two workers that say who they are, the first full; what `leave` and `start` answer is the test's. */
  async function full(
    over: Readonly<{ up?: readonly number[]; leave?: boolean; start?: boolean }> = {},
  ) {
    root = sharedRoot()
    const up = new Set(over.up ?? [1, 2])
    for (const slot of [1, 2])
      await workerAt(root, slot, () => ({ status: 200, text: `slot ${String(slot)}` }))
    const asked: unknown[] = []
    const front = new Front({
      stateRoot: root,
      slots: [
        { role: 'worker', slot: 1 },
        { role: 'worker', slot: 2 },
      ],
      live: slot => up.has(slot),
      status: slot => (up.has(slot) ? 'up' : 'cold'),
      start: async slot => {
        if (over.start === true) up.add(slot)
        return over.start === true
      },
      busyAt: 1,
      leave: async (slot, unit) => {
        asked.push([slot, unit])
        return over.leave !== false
      },
      write: () => undefined,
      stderr: () => undefined,
    })
    const one = { role: 'worker', slot: 1 } as const
    front.announced(one, { announce: 'routes', routes: ROUTES, owner: 'worker-1' })
    front.announced(one, { announce: 'held', unit: '/rest' })
    front.announced(one, { announce: 'runs', unit: '/other', on: true })
    const { url } = await door(front)
    const call = async (name: string): Promise<string> => {
      const body = JSON.stringify({ session: 'rest' })
      const answered = await fetch(`${url}/api/session/v2/${name}`, { method: 'POST', body })
      return `${String(answered.status)} ${await answered.text()}`
    }
    return { front, asked, call }
  }

  it('has the unit moved for a call that changes it, and every later call follows it', async () => {
    const { asked, call } = await full()
    expect(await call('send-input')).toBe('200 slot 2')
    expect(await call('read-history')).toBe('200 slot 2')
    expect(asked).toEqual([[1, '/rest']])
  })

  it('serves a call that only reads where the unit is', async () => {
    const { asked, call } = await full()
    expect(await call('read-history')).toBe('200 slot 1')
    expect(asked).toEqual([])
  })

  it('starts a worker for it, and serves it where it is when that worker does not come up or the unit is kept', async () => {
    expect(await (await full({ up: [1], start: true })).call('send-input')).toBe('200 slot 2')
    const failed = await full({ up: [1], start: false })
    expect(await failed.call('send-input')).toBe('200 slot 1')
    expect(failed.asked).toEqual([])
    const kept = await full({ leave: false })
    expect(await kept.call('send-input')).toBe('200 slot 1')
    expect(kept.asked).toHaveLength(1)
  })

  it('hears from the beat of the worker that the run which filled it ended', async () => {
    const { front, asked, call } = await full()
    front.beat(1, { working: [], running: [] })
    expect(await call('send-input')).toBe('200 slot 1')
    expect(asked).toEqual([])
  })

  it('keeps counting what a worker with more units than it lists said last', async () => {
    const { front, call } = await full()
    front.beat(1, { working: [], more: true })
    expect(await call('send-input')).toBe('200 slot 2')
  })
})

describe('a request that waits holds a constant number of things, and lets them go when its client leaves', () => {
  const TENANT = {
    organization: 'org_1agv4vfym4e07zx6k6nt7md0nr',
    account: 'acc_znvan1y6t8hz4rr91pmkan1cx4',
  }
  const BEATS = 20

  /** One worker; `answer` says what it answers, `runs` whether the door sees it running. */
  async function waiting(answer: () => { status: number; text: string; owner?: string }) {
    root = sharedRoot()
    const worker = { runs: true, asked: 0, looked: 0 }
    await workerAt(root, 1, () => {
      worker.asked += 1
      return answer()
    })
    const front = new Front({
      stateRoot: root,
      slots: [{ role: 'worker', slot: 1 }],
      live: () => {
        worker.looked += 1
        return worker.runs
      },
      write: () => undefined,
      stderr: () => undefined,
      returning: { everyMs: 2, withinMs: 30_000 },
    })
    front.announced(
      { role: 'worker', slot: 1 },
      { announce: 'routes', routes, owner: 'worker-1', maxBytes: 1 << 20 },
    )
    const { url, server } = await door(front)
    const answers: ServerResponse[] = []
    server.on('request', (_incoming, outgoing) => answers.push(outgoing))
    const leaving = new AbortController()
    const post = (path: string, body: unknown) =>
      fetch(`${url}/api/${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
        signal: leaving.signal,
      })
    const listeners = () => answers.at(-1)?.listenerCount('close')
    return { worker, post, listeners, leave: () => leaving.abort() }
  }

  const beats = async (count: () => number, more = BEATS) => {
    const from = count()
    await vi.waitFor(() => expect(count()).toBeGreaterThanOrEqual(from + more), { timeout: 5000 })
  }

  it('hangs no further listener on the answer while a tenant waits for an owner the ledger still sees', async () => {
    let owner: string | undefined = 'worker-3'
    const { worker, post, listeners } = await waiting(() =>
      owner === undefined ? { status: 200, text: 'served' } : { status: 409, owner, text: '' },
    )
    const answer = post('settings/v1/read', { tenant: TENANT })
    await beats(() => worker.asked, 2)
    const before = listeners()
    await beats(() => worker.asked)
    expect(listeners()).toBe(before)
    owner = undefined
    expect(await (await answer).text()).toBe('served')
  })

  it('hangs no further listener on the answer while a session waits for its worker to run again', async () => {
    const { worker, post, listeners } = await waiting(() => ({ status: 200, text: 'served' }))
    const send = () => post('session/v2/send-input', { session: 'ses_a' })
    expect((await send()).status).toBe(200)
    worker.runs = false
    const answer = send()
    await beats(() => worker.looked)
    const before = listeners()
    await beats(() => worker.looked)
    expect(listeners()).toBe(before)
    worker.runs = true
    expect(await (await answer).text()).toBe('served')
  })

  it('stops waiting when the client leaves: no worker is asked for it any more', async () => {
    const { worker, post, leave } = await waiting(() => ({
      status: 409,
      owner: 'worker-3',
      text: '',
    }))
    const answer = post('settings/v1/read', { tenant: TENANT })
    await beats(() => worker.asked, 3)
    leave()
    await expect(answer).rejects.toThrow()
    await vi.waitFor(async () => {
      const asked = worker.asked
      await new Promise(resolve => setTimeout(resolve, 60))
      expect(worker.asked).toBe(asked)
    })
  })

  it('sends nothing on when the client leaves while the slot it needs is being started', async () => {
    root = sharedRoot()
    const seen: string[] = []
    await workerAt(root, 1, () => {
      seen.push('one')
      return { status: 200, text: 'served' }
    })
    const slot = { up: false, started: Promise.withResolvers<boolean>() }
    const asked = Promise.withResolvers<void>()
    const front = new Front({
      stateRoot: root,
      slots: [{ role: 'worker', slot: 1 }],
      live: () => slot.up,
      status: () => (slot.up ? 'up' : 'cold'),
      start: () => {
        asked.resolve()
        return slot.started.promise
      },
      write: () => undefined,
      stderr: () => undefined,
    })
    front.announced(
      { role: 'worker', slot: 1 },
      { announce: 'routes', routes, owner: 'worker-1', maxBytes: 1 << 20 },
    )
    const { url, server } = await door(front)
    const gone = Promise.withResolvers<void>()
    server.on('request', (_incoming, outgoing) => outgoing.once('close', () => gone.resolve()))
    const leaving = new AbortController()
    const send = (signal?: AbortSignal) =>
      fetch(`${url}/api/session/v2/send-input`, {
        method: 'POST',
        body: JSON.stringify({ session: 'ses_a' }),
        ...(signal === undefined ? {} : { signal }),
      })
    const answer = send(leaving.signal)
    await asked.promise
    leaving.abort()
    await expect(answer).rejects.toThrow()
    await gone.promise
    slot.up = true
    slot.started.resolve(true)
    expect((await send()).status).toBe(200)
    expect(seen).toEqual(['one'])
  })

  it('breaks the request it sent on when the client leaves while a worker is at it', async () => {
    root = sharedRoot()
    const [arrived, broken] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
    const worker = createServer(incoming => {
      incoming.once('close', () => broken.resolve())
      arrived.resolve()
    })
    servers.push(worker)
    await new Promise<void>(resolve => {
      worker.listen(socketOf(root, { role: 'worker', slot: 1 }), resolve)
    })
    const front = new Front({
      stateRoot: root,
      slots: [{ role: 'worker', slot: 1 }],
      live: () => true,
      write: () => undefined,
      stderr: () => undefined,
    })
    const { url } = await door(front)
    const leaving = new AbortController()
    const answer = fetch(`${url}/api/any/v1/read`, { method: 'POST', signal: leaving.signal })
    await arrived.promise
    leaving.abort()
    await expect(answer).rejects.toThrow()
    await broken.promise
  })
})
