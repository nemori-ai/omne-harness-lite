import { afterEach, describe, expect, it, vi } from 'vitest'
import { SseStream } from '../src/observation-hub/sse.ts'
import { writeAnswer } from '../src/pipeline/answer.ts'
import { sleep, type SseClient } from './support/entry.ts'
import {
  MESSAGE_ID,
  call,
  held,
  observe,
  startAccessFixture,
  type AccessFixture,
  type Held,
} from './support/access-kit.ts'
import { holdResponse, type HeldResponse } from './support/held-response.ts'
import { manualClock } from './support/manual-clock.ts'

const NOTE = { noteId: 'n-1', title: 'first note' }

let fixture: AccessFixture | undefined
let response: HeldResponse | undefined
let gates: Held<void>[]
let holding = true

afterEach(async () => {
  holding = false
  for (const gate of gates) gate.resolve()
  await fixture?.stop()
  await response?.dispose()
  fixture = undefined
  response = undefined
})

function gated(): () => Promise<void> {
  gates = []
  holding = true
  return () => {
    if (!holding) return Promise.resolve()
    const gate = held<void>()
    gates.push(gate)
    return gate.promise
  }
}

async function entry(): Promise<AccessFixture> {
  fixture = await startAccessFixture({ beforeOutbound: gated() })
  return fixture
}

async function gateEntered(count: number): Promise<Held<void>> {
  while (gates.length < count) await sleep(2)
  return gates[count - 1] as Held<void>
}

async function nothingYet(pending: Promise<unknown>): Promise<void> {
  let settled = false
  void pending.then(() => (settled = true))
  await sleep(30)
  expect(settled).toBe(false)
}

describe('an answer to a call', () => {
  it('leaves only after the gate lets it pass, with what the handler answered', async () => {
    const started = await entry()
    const reply = call(started.port, 'read-note', { body: '{"noteId":"n-1"}' })
    const gate = await gateEntered(1)
    expect(started.notes.calls).toHaveLength(1)
    await nothingYet(reply)
    gate.resolve()
    const answered = await reply
    expect(answered.status).toBe(200)
    expect(answered.text).toBe(
      '{"outcome":"succeeded","body":{"noteId":"n-1","title":"first note"}}',
    )
  })

  it('says unknown and closes the connection when the gate refuses', async () => {
    const started = await entry()
    const reply = call(started.port, 'read-note', { body: '{"noteId":"n-1"}' })
    ;(await gateEntered(1)).reject(new Error('not on disk'))
    const answered = await reply
    expect(answered.status).toBe(500)
    expect(answered.text).toBe('{"outcome":"unknown","body":{}}')
    expect(answered.headers['omne-message-id']).toBe(MESSAGE_ID)
    expect(answered.headers.connection).toBe('close')
  })

  it('that refuses the body waits for the gate too', async () => {
    const started = await entry()
    const reply = call(started.port, 'read-note', { body: '{' })
    const gate = await gateEntered(1)
    await nothingYet(reply)
    gate.resolve()
    expect((await reply).status).toBe(400)
    expect(started.notes.calls).toEqual([])
  })
})

describe('an observation', () => {
  const opened = (started: AccessFixture): SseClient => observe(started.port, 'watch-note')

  it('sends neither its head nor a frame before the gate lets each pass', async () => {
    const started = await entry()
    const client = opened(started)
    const head = await gateEntered(1)
    await nothingYet(client.status)
    head.resolve()
    expect(await client.status).toBe(200)
    const feed = await started.notes.opened(1)
    feed.push(NOTE)
    const first = await gateEntered(2)
    feed.push({ ...NOTE, title: 'second' })
    await sleep(30)
    expect(client.events()).toEqual([])
    expect(gates).toHaveLength(2)
    first.resolve()
    await client.waitForEvents(1)
    expect(client.events()).toEqual([{ kind: 'frame', frame: NOTE }])
    ;(await gateEntered(3)).resolve()
    await client.waitForEvents(2)
  })

  it('sends a frame its contributor says rests on nothing stored without the gate, and holds the ones after it', async () => {
    fixture = await startAccessFixture({ beforeOutbound: gated() })
    fixture.notes.rests.restsOnNothing = frame => (frame as typeof NOTE).title === 'free'
    const client = opened(fixture)
    ;(await gateEntered(1)).resolve()
    const feed = await fixture.notes.opened(1)
    feed.push({ ...NOTE, title: 'free' })
    await client.waitForEvents(1)
    expect(gates).toHaveLength(1)
    feed.push(NOTE)
    const held = await gateEntered(2)
    feed.push({ ...NOTE, title: 'free' })
    await sleep(30)
    expect(client.events()).toHaveLength(1)
    held.resolve()
    await client.waitForEvents(3)
    expect(gates).toHaveLength(2)
  })

  it('holds a frame at the gate when saying what it rests on throws', async () => {
    fixture = await startAccessFixture({ beforeOutbound: gated() })
    fixture.notes.rests.restsOnNothing = () => {
      throw new Error('cannot say')
    }
    const client = opened(fixture)
    ;(await gateEntered(1)).resolve()
    const feed = await fixture.notes.opened(1)
    feed.push(NOTE)
    const held = await gateEntered(2)
    expect(client.events()).toEqual([])
    held.resolve()
    await client.waitForEvents(1)
  })

  it('is cut off without the frame when the gate refuses', async () => {
    const started = await entry()
    const client = opened(started)
    ;(await gateEntered(1)).resolve()
    const feed = await started.notes.opened(1)
    feed.push(NOTE)
    ;(await gateEntered(2)).reject(new Error('not on disk'))
    await client.ended
    expect(client.events()).toEqual([])
  })
})

describe('SseStream', () => {
  it('passes the gate once for each thing it writes, in the order they were given', async () => {
    response = await holdResponse()
    const { res } = response
    const write = vi.spyOn(res, 'write')
    const pass = gated()
    const stream = new SseStream(res, 20, manualClock(), pass)
    stream.open(200, '{"n":1}')
    stream.event('{"n":2}')
    expect(gates).toHaveLength(1)
    expect(write).not.toHaveBeenCalled()
    ;(await gateEntered(1)).resolve()
    ;(await gateEntered(2)).resolve()
    await stream.written()
    expect(write.mock.calls.map(([text]) => text)).toEqual([
      'data: {"n":1}\n\n',
      'data: {"n":2}\n\n',
    ])
  })

  it('counts no bytes for its end', async () => {
    response = await holdResponse()
    const stream = new SseStream(response.res, 20, manualClock(), gated())
    stream.open(200, '{"n":1}')
    const queued = stream.queuedFrameBytes
    expect(queued).toBeGreaterThan(0)
    stream.end()
    expect(stream.queuedFrameBytes).toBe(queued)
  })

  it('writes nothing once the client left while it waited at the gate', async () => {
    response = await holdResponse()
    const { res } = response
    const write = vi.spyOn(res, 'write')
    const stream = new SseStream(res, 20, manualClock(), gated())
    stream.open(200, '{"n":1}')
    const gate = await gateEntered(1)
    res.destroy()
    while (!stream.closed) await sleep(2)
    gate.resolve()
    await sleep(20)
    expect(write).not.toHaveBeenCalled()
  })
})

describe('writeAnswer', () => {
  it('writes nothing when the response is gone by the time the gate lets it pass', async () => {
    response = await holdResponse()
    const { res } = response
    const head = vi.spyOn(res, 'writeHead')
    const pass = gated()
    const written = writeAnswer(
      res,
      { outcome: 'succeeded', body: { kind: 'null' }, close: false },
      pass,
    )
    const gate = await gateEntered(1)
    res.destroy()
    gate.resolve()
    await written
    expect(head).not.toHaveBeenCalled()
  })
})
