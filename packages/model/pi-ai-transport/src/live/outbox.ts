import type {
  LiveCommand,
  LiveCommandOutcome,
  ModelOperationId,
} from '@omne-harness/model-contract'
import type { LiveFact } from '@omne-harness/model-contract/provider'
import { piecesWithin, type TextCount } from './pieces.ts'
import type { LiveTimer } from './segments.ts'
import { createTurnWriteGate, TURN_WRITE_CAP_MS } from './turn-gate.ts'
import { commandMessage, type WireFact } from './wire.ts'

type Message = Readonly<Record<string, unknown>>
/** The most tokens one append takes, and how they are counted. */
export type AppendLimit = Readonly<{ most: number; count: TextCount }>
type Told = { readonly id: ModelOperationId; left: number }

/** What is said into an open session goes out here, one command after another, on either way a session goes: a context
 *  waits out the turn of the person, and a command past the limit of an append goes as several and is still one. */
export function commandOutbox(
  input: Readonly<{
    say(message: Message): void
    push(fact: LiveFact): void
    append: AppendLimit
    timer: LiveTimer
    capMs?: number
  }>,
) {
  const { say, push, append } = input
  const gate = createTurnWriteGate(say, input.timer, input.capMs ?? TURN_WRITE_CAP_MS)
  const told = new Map<string, Told>()
  let ended = false
  let queue: Promise<void> | null = null

  /** Now when nothing is ahead of it, else after what is. */
  const inTurn = (work: () => void | Promise<void>) => {
    const after = queue === null ? work() : queue.then(() => (ended ? undefined : work()))
    if (after === undefined) return
    const settled = after
      .catch(() => {})
      .then(() => {
        if (queue === settled) queue = null
      })
    queue = settled
  }
  const reject = (id: ModelOperationId, message: string) => {
    const outcome: LiveCommandOutcome = { rejected: { code: null, message } }
    push({ kind: 'command', id, outcome })
  }
  const write = (command: LiveCommand, message: Message) =>
    command.use === 'context' ? gate.sendContext(message) : say(message)

  async function inPieces(command: LiveCommand, id: ModelOperationId, message: Message) {
    const pieces = await piecesWithin(String(message.content), append.most, append.count)
    if (ended) return
    const group: Told = { id, left: pieces.length }
    pieces.forEach((content, index) => {
      const part = `${id}_${index}`
      told.set(part, group)
      write(command, { ...message, event_id: part, content })
    })
  }

  return {
    send(command: LiveCommand, id: ModelOperationId): void {
      const message = commandMessage(command, id)
      if (message === null) return reject(id, 'content-not-text')
      const fits = Buffer.byteLength(String(message.content)) <= append.most
      inTurn(() => (fits ? write(command, message) : inPieces(command, id, message)))
    },
    /** What a message heard means for what was said: the answer to a piece is held until all of its command are in. */
    heard(fact: WireFact): WireFact | null {
      if (fact.kind === 'event') {
        const { event } = fact
        if (event.t === 'transcript' && event.who === 'caller') gate.onCallerDelta()
        else if (event.t === 'delegation' || event.t === 'transcript') gate.onModelCommitted()
        return fact
      }
      const group = fact.kind === 'command' ? told.get(fact.id) : undefined
      if (fact.kind !== 'command' || group === undefined) return fact
      told.delete(fact.id)
      group.left -= 1
      if (fact.outcome === 'accepted') return group.left === 0 ? { ...fact, id: group.id } : null
      if (group.left < 0) return null
      group.left = Number.NEGATIVE_INFINITY
      return { ...fact, id: group.id }
    },
    /** After all that was said before it. */
    last(message: Message): void {
      inTurn(() => {
        gate.flush()
        say(message)
      })
    },
    end(): void {
      ended = true
      gate.end()
      told.clear()
    },
  }
}
