import { createHash } from 'node:crypto'
import type { BlockId } from '@omne-harness/content-block'
import type { LiveEvent, LiveFrame, Termination } from '@omne-harness/model-contract'
import type { MessageId, SystemReminderMessage } from '@omne-harness/message'
import type {
  DurableEvidence,
  LiveFrameFact,
  ProducerRef,
  SessionEntriesInterpretation,
} from '@omne-harness/session-contract'

type Heard = Extract<SessionEntriesInterpretation, { kind: 'live-heard' }>

const VISIBLE = { toHuman: true, toModel: true } as const
const digest = (parts: unknown): string =>
  createHash('sha256').update(JSON.stringify(parts)).digest('base64url')
const data = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

function eventText(event: LiveEvent): string {
  switch (event.t) {
    case 'started':
      return 'the session opened'
    case 'transcript':
      return `${event.who === 'caller' ? 'the caller' : 'the model'} said: ${event.text}`
    case 'answer':
      return `question ${event.name} on the ${event.who}'s last words: probability ${String(event.probability)}`
    case 'decided':
      return `decision ${event.id}${event.tag === null ? '' : ` (${event.tag})`} answered`
    case 'delegation':
      return `the model handed over work ${event.id}`
    case 'asleep':
      return event.on ? 'it fell asleep' : 'it woke up'
    case 'command':
      return event.outcome === 'accepted'
        ? `command ${event.id} was taken`
        : `command ${event.id} was refused: ${event.outcome.rejected.message}`
  }
}

/** An event as a sentence. What was said keeps the mark it ends in, a comma too; the rest ends in a full stop. */
const sentence = (event: LiveEvent): string =>
  event.t === 'transcript' && /\p{P}$/u.test(event.text) ? eventText(event) : `${eventText(event)}.`

function endText(termination: Termination): string {
  if (termination.kind === 'completed') return 'it ended'
  if (termination.kind === 'interrupted') return 'it was interrupted'
  return `it failed: ${JSON.stringify(termination.fault)}`
}

function frameOf(call: string, seq: number, at: string, event: LiveEvent): LiveFrameFact {
  switch (event.t) {
    case 'started':
      return { call, kind: 'started', seq, at }
    case 'transcript': {
      const { who, text, startMs, endMs } = event
      return { call, kind: 'transcript', seq, who, text, startMs, endMs }
    }
    case 'asleep':
      return { call, kind: event.on ? 'asleep' : 'awake', seq }
    default:
      return { call, kind: event.t, seq }
  }
}

function heard(
  producer: ProducerRef,
  at: string,
  said: unknown,
  frame: LiveFrameFact,
  text: string,
  source: DurableEvidence,
): Heard {
  const id = digest(['live-reminder', producer.call, at])
  const reminder: SystemReminderMessage = {
    id: `msg_${id}` as MessageId,
    role: 'system_reminder',
    blocks: [
      {
        kind: 'text',
        id: `blk_${id}` as BlockId,
        visibility: VISIBLE,
        text: `Live call ${producer.call}: ${text}`,
      },
    ],
  }
  return { kind: 'live-heard', producer, at, said, frame, reminder, source }
}

/** Each frame a live call delivered: an event by its number, or the run of numbers dropped there. */
export function liveFramesHeard(
  producer: ProducerRef,
  frames: readonly LiveFrame[],
  source: DurableEvidence,
): readonly Heard[] {
  const { call } = producer
  return frames.map(frame =>
    'gap' in frame
      ? heard(
          producer,
          `gap-${frame.gap.from}-${frame.gap.to}`,
          { call, gap: { ...frame.gap } },
          { call, kind: 'gap', from: frame.gap.from, to: frame.gap.to },
          `events ${frame.gap.from} to ${frame.gap.to} were dropped.`,
          source,
        )
      : heard(
          producer,
          `seq-${frame.seq}`,
          { call, seq: frame.seq, at: frame.at, event: data(frame.event) },
          frameOf(call, frame.seq, frame.at, frame.event),
          sentence(frame.event),
          source,
        ),
  )
}

function endOf(call: string, termination: Termination): LiveFrameFact {
  const { kind } = termination
  return kind === 'failed'
    ? { call, kind: 'ended', outcome: kind, reason: termination.fault.cause }
    : { call, kind: 'ended', outcome: kind }
}

/** How a live call ended: the last input of its source. */
export const liveEndHeard = (
  producer: ProducerRef,
  termination: Termination,
  source: DurableEvidence,
): Heard =>
  heard(
    producer,
    'ended',
    { call: producer.call, ended: data(termination) },
    endOf(producer.call, termination),
    `${endText(termination)}.`,
    source,
  )
