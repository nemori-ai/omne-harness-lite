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

/** In the daemon: passes one request to a child under a topic and relays every line of its reply. */
export function askChild(
  child: Readonly<{ process: ChildProcess; exited: Promise<void>; role: string }>,
  topic: string = CONTROL_TOPIC,
): ChannelHandler {
  return (asking, tell) =>
    new Promise<void>(resolve => {
      asked += 1
      const control = asked
      let settled = false
      const settle = (): void => {
        if (settled) return
        settled = true
        child.process.off('message', onMessage)
        resolve()
      }
      const onMessage = (said: unknown): void => {
        if (settled || typeof said !== 'object' || said === null) return
        const reply = said as Said
        if (reply.control !== control) return
        if (reply.line !== undefined) tell(reply.line)
        if (reply.done === true) settle()
      }
      child.process.on('message', onMessage)
      void child.exited.then(() => {
        if (settled) return
        tell({ kind: 'result', outcome: 'failed', detail: `the ${child.role} process ended` })
        settle()
      })
      if (!child.process.connected) {
        tell({ kind: 'result', outcome: 'failed', detail: `the ${child.role} process ended` })
        settle()
        return
      }
      child.process.send({ control, topic, request: asking })
    })
}
