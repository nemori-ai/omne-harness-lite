// What the daemon and a child say to each other over the channel between them, with no process started.
import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it } from 'vitest'
import {
  announceToParent,
  answerParent,
  askChild,
  pendingOf,
  sayToParent,
  tellChild,
} from '../src/parent-channel.ts'

type Line = Readonly<Record<string, unknown>>

function fakeChild(connected = true) {
  const sent: Record<string, unknown>[] = []
  const emitter = new EventEmitter()
  let end: () => void = () => undefined
  const exited = new Promise<void>(resolve => (end = resolve))
  const process = Object.assign(emitter, {
    connected,
    send: (message: Record<string, unknown>) => sent.push(message),
  })
  return { child: { process, exited, role: 'worker' } as never, sent, emitter, end }
}

/** As Node answers a send the other side is gone for: to who sent it when they listen, else as an error event. */
const closedTo =
  (emitter: EventEmitter) =>
  (_message: unknown, told?: (error: Error | null) => void): boolean => {
    const closed = new Error('Channel closed')
    if (told === undefined) emitter.emit('error', closed)
    else told(closed)
    return false
  }

describe('the daemon asking a child', () => {
  it('sends the request under the topic, relays the lines of its own answer, and ends when the child says done', async () => {
    const { child, sent, emitter } = fakeChild()
    const lines: Line[] = []
    const asking = askChild(child, 'unit')({ adopt: 'u-1' }, line => lines.push(line))
    expect(sent).toHaveLength(1)
    const { control } = sent[0] as { control: number }
    expect(sent[0]).toEqual({ control, topic: 'unit', request: { adopt: 'u-1' } })
    emitter.emit('message', 'a bare word')
    emitter.emit('message', null)
    emitter.emit('message', { control: control + 1, line: { kind: 'of another question' } })
    emitter.emit('message', { control, line: { kind: 'one' } })
    emitter.emit('message', { control, line: { kind: 'two' }, done: true })
    await asking
    emitter.emit('message', { control, line: { kind: 'after the end' } })
    expect(lines).toEqual([{ kind: 'one' }, { kind: 'two' }])
    expect(pendingOf(child)).toBe(0)
  })

  it('asks under the control topic when none is named, and numbers each question apart', async () => {
    const { child, sent, emitter } = fakeChild()
    const first = askChild(child)('a', () => undefined)
    const second = askChild(child)('b', () => undefined)
    const [one, two] = sent as { control: number; topic: string }[]
    expect([one?.topic, two?.topic]).toEqual(['control', 'control'])
    expect(two?.control).toBe((one?.control ?? 0) + 1)
    emitter.emit('message', { control: one?.control, done: true })
    emitter.emit('message', { control: two?.control, done: true })
    await Promise.all([first, second])
  })

  it('answers failed, and ends, when the child ended before it answered', async () => {
    const { child, end } = fakeChild()
    const lines: Line[] = []
    const asking = askChild(child)('a', line => lines.push(line))
    end()
    await asking
    expect(lines).toEqual([
      { kind: 'result', outcome: 'failed', detail: 'the worker process ended' },
    ])
  })

  it('listens to a child once however many questions are in flight, and leaves nothing behind per question', async () => {
    const { child, sent, emitter } = fakeChild()
    const asked = Array.from({ length: 50 }, (_, at) => askChild(child)(at, () => undefined))
    expect(emitter.listenerCount('message')).toBe(1)
    for (const message of sent) emitter.emit('message', { control: message['control'], done: true })
    await Promise.all(asked)
    expect(emitter.listenerCount('message')).toBe(1)
    const more = Array.from({ length: 50 }, (_, at) => askChild(child)(at, () => undefined))
    for (const message of sent.slice(50))
      emitter.emit('message', { control: message['control'], done: true })
    await Promise.all(more)
    expect(emitter.listenerCount('message')).toBe(1)
    expect(pendingOf(child)).toBe(0)
  })

  it('answers failed, and throws nothing, when the channel closed before the request went out', async () => {
    const { child, emitter } = fakeChild()
    Object.assign(emitter, { send: closedTo(emitter) })
    const lines: Line[] = []
    await askChild(child)('a', line => lines.push(line))
    expect(lines).toEqual([
      { kind: 'result', outcome: 'failed', detail: 'the worker process ended' },
    ])
    expect(pendingOf(child)).toBe(0)
  })

  it('tells a child something, which is lost and no error when the child is gone', () => {
    const { child, sent, emitter } = fakeChild()
    const { process: to } = child as Parameters<typeof askChild>[0]
    tellChild(to, { control: 'ping' })
    expect(sent).toEqual([{ control: 'ping' }])
    Object.assign(emitter, { send: closedTo(emitter) })
    expect(() => tellChild(to, { control: 'ping' })).not.toThrow()
    Object.assign(emitter, { connected: false, send: undefined })
    expect(() => tellChild(to, { control: 'ping' })).not.toThrow()
  })

  it('sends nothing to a child it is no longer connected to', async () => {
    const { child, sent, end } = fakeChild(false)
    const asking = askChild(child)('a', () => undefined)
    expect(sent).toEqual([])
    end()
    await asking
  })
})

describe('a child of the daemon', () => {
  const real = process.send
  const sent: Record<string, unknown>[] = []
  const mine = (message: unknown): boolean =>
    typeof message === 'object' &&
    message !== null &&
    ('control' in message || 'announce' in message)
  const sendWith = (send: unknown): void => void Reflect.set(process, 'send', send)
  const asChild = (): void => {
    sent.length = 0
    sendWith((message: unknown, ...rest: unknown[]) => {
      if (!mine(message))
        return (real as ((...args: unknown[]) => boolean) | undefined)?.call(
          process,
          message,
          ...rest,
        )
      sent.push(message as Record<string, unknown>)
      return true
    })
  }
  afterEach(() => sendWith(real))
  const settled = async (count: number): Promise<void> => {
    for (let tries = 0; tries < 200 && sent.length < count; tries += 1)
      await new Promise(resolve => setImmediate(resolve))
  }

  it('answers what the daemon passes on under its topic, line by line, and says when it is done', async () => {
    asChild()
    const heard: unknown[] = []
    const channel = answerParent('unit', async (asking, tell) => {
      heard.push(asking)
      tell({ kind: 'unit', owner: 'worker-2' })
    })
    expect(channel.path).toBe('parent:unit')
    process.emit(
      'message',
      { control: 41, topic: 'unit', request: { adopt: 'u-1' } } as never,
      undefined,
    )
    await settled(2)
    expect(heard).toEqual([{ adopt: 'u-1' }])
    expect(sent).toEqual([
      { control: 41, line: { kind: 'unit', owner: 'worker-2' } },
      { control: 41, done: true },
    ])
    await channel.close()
  })

  it('says failed for a topic nobody answers and for an answer that threw, and still says done', async () => {
    asChild()
    const channel = answerParent('unit', async () => {
      throw new Error('the unit broke')
    })
    process.emit('message', { control: 42, topic: 'another', request: null } as never, undefined)
    process.emit('message', { control: 43, topic: 'unit', request: null } as never, undefined)
    await settled(4)
    expect(sent).toEqual(
      expect.arrayContaining([
        { control: 42, line: { kind: 'result', outcome: 'failed', detail: 'nobody answers this' } },
        { control: 42, done: true },
        {
          control: 43,
          line: { kind: 'result', outcome: 'failed', detail: 'Error: the unit broke' },
        },
        { control: 43, done: true },
      ]),
    )
    expect(sent).toHaveLength(4)
    await channel.close()
  })

  it('takes a message with no topic as the control topic, and no message that is not a question', async () => {
    asChild()
    const heard: unknown[] = []
    const channel = answerParent('control', async asking => void heard.push(asking))
    process.emit('message', { announce: 'not a question' } as never, undefined)
    process.emit('message', { control: 44, request: 'stop' } as never, undefined)
    await settled(1)
    expect(heard).toEqual(['stop'])
    expect(sent).toEqual([{ control: 44, done: true }])
    await channel.close()
  })

  it('stops answering once its channel is closed', async () => {
    asChild()
    const heard: unknown[] = []
    const before = process.listenerCount('message')
    const channel = answerParent('unit', async asking => void heard.push(asking))
    expect(process.listenerCount('message')).toBe(before + 1)
    await channel.close()
    expect(process.listenerCount('message')).toBe(before)
    process.emit('message', { control: 45, topic: 'unit', request: 'late' } as never, undefined)
    await new Promise(resolve => setImmediate(resolve))
    expect(heard).toEqual([])
    expect(sent).toEqual([])
  })

  it('answers a daemon that is gone without an error, for the channel still has to say it closed', async () => {
    const emitter = new EventEmitter()
    const errors: unknown[] = []
    emitter.on('error', error => errors.push(error))
    const closed = closedTo(emitter)
    let said = 0
    sendWith((message: unknown, ...rest: unknown[]) => {
      if (!mine(message))
        return (real as ((...args: unknown[]) => boolean) | undefined)?.call(
          process,
          message,
          ...rest,
        )
      said += 1
      return closed(message, rest[0] as never)
    })
    const channel = answerParent('unit', async (_asking, tell) => tell({ kind: 'unit' }))
    process.emit('message', { control: 46, topic: 'unit', request: 'late' } as never, undefined)
    for (let tries = 0; tries < 200 && said < 2; tries += 1)
      await new Promise(resolve => setImmediate(resolve))
    sayToParent({ control: 'pong' })
    expect([said, errors]).toEqual([3, []])
    await channel.close()
  })

  it('tells the daemon about itself, and says nothing when it has no daemon', () => {
    asChild()
    announceToParent({ announce: 'routes', routes: [] })
    expect(sent).toEqual([{ announce: 'routes', routes: [] }])
    sendWith(undefined)
    expect(() => announceToParent({ announce: 'routes', routes: [] })).not.toThrow()
    expect(sent).toHaveLength(1)
  })
})
