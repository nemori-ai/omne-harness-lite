import type { ChildProcess } from 'node:child_process'
import type { Channel, ChannelHandler } from './control-channel.ts'

type Line = Readonly<Record<string, unknown>>
type Asked = Readonly<{ control: number; topic?: string; request: unknown }>
type Said = Readonly<{ control: number; line?: Line; done?: true }>

/** The topic of what came in on the control port of the state directory and the daemon passed on. */
export const CONTROL_TOPIC = 'control'

/** The topic of a unit the daemon gives a worker to claim, with no request of a client behind it. */
export const UNIT_TOPIC = 'unit'

/** What a child says to the daemon about itself, besides the answers to what the daemon asked. */
export type Announcement = Readonly<{ announce: string } & Record<string, unknown>>

/** In a child of the daemon: says something the daemon has to know, not an answer to a question. */
export function announceToParent(message: Announcement): void {
  if (process.send === undefined) return
  process.send(message, () => undefined)
}

const topics = new Map<string, ChannelHandler>()

function onParentMessage(message: unknown): void {
  if (typeof message !== 'object' || message === null || !('control' in message)) return
  const { control, topic, request } = message as Asked
  const tell = (line: Line): void => void process.send?.({ control, line })
  const handle = topics.get(topic ?? CONTROL_TOPIC)
  const answered =
    handle === undefined
      ? Promise.resolve(tell({ kind: 'result', outcome: 'failed', detail: 'nobody answers this' }))
      : handle(request, tell)
  void answered
    .catch((error: unknown) => tell({ kind: 'result', outcome: 'failed', detail: String(error) }))
    .finally(() => process.send?.({ control, done: true }))
}

/** In a child of the daemon: answers what the daemon passes on under one topic. */
export function answerParent(topic: string, handle: ChannelHandler): Channel {
  if (topics.size === 0) process.on('message', onParentMessage)
  topics.set(topic, handle)
  return {
    path: `parent:${topic}`,
    close: () => {
      topics.delete(topic)
      if (topics.size === 0) process.off('message', onParentMessage)
      return Promise.resolve()
    },
  }
}

let asked = 0

type Child = Readonly<{ process: ChildProcess; exited: Promise<void>; role: string }>
type Pending = Readonly<{ tell: (line: Line) => void; settle: () => void }>

/**
 * The questions in flight to each child, answered by one listener per child: one message listener and
 * one wait on its end, however many questions it is asked over its life.
 */
const inFlight = new WeakMap<ChildProcess, Map<number, Pending>>()

function pendingTo(child: Child): Map<number, Pending> {
  const known = inFlight.get(child.process)
  if (known !== undefined) return known
  const pending = new Map<number, Pending>()
  inFlight.set(child.process, pending)
  child.process.on('message', (said: unknown) => {
    if (typeof said !== 'object' || said === null) return
    const reply = said as Said
    const waiting = pending.get(reply.control)
    if (waiting === undefined) return
    if (reply.line !== undefined) waiting.tell(reply.line)
    if (reply.done === true) waiting.settle()
  })
  void child.exited.then(() => {
    for (const waiting of [...pending.values()]) {
      waiting.tell({ kind: 'result', outcome: 'failed', detail: `the ${child.role} process ended` })
      waiting.settle()
    }
  })
  return pending
}

/** How many questions to this child wait for their answer: for the tests of what the daemon holds. */
export const pendingOf = (child: Child): number => inFlight.get(child.process)?.size ?? 0

/** In the daemon: passes one request to a child under a topic and relays every line of its reply. */
export function askChild(child: Child, topic: string = CONTROL_TOPIC): ChannelHandler {
  return (asking, tell) =>
    new Promise<void>(resolve => {
      asked += 1
      const control = asked
      if (!child.process.connected) {
        tell({ kind: 'result', outcome: 'failed', detail: `the ${child.role} process ended` })
        resolve()
        return
      }
      const pending = pendingTo(child)
      pending.set(control, {
        tell,
        settle: () => {
          pending.delete(control)
          resolve()
        },
      })
      child.process.send({ control, topic, request: asking })
    })
}
