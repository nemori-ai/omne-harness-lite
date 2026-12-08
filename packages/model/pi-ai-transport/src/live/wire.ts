import {
  decodeModelOperationId,
  type LiveCommand,
  type LiveAsk,
  type LiveCommandOutcome,
  type LiveModelRequest,
  type MediaFrame,
  type ModelOperationId,
} from '@omne-harness/model-contract'
import type { CallAccountReport, LiveFact } from '@omne-harness/model-contract/provider'
import type { RouteAccounting } from '../config.ts'
import { unreportedCost } from '../cost-lookup.ts'

type Message = Readonly<Record<string, unknown>>
type Accounting = Pick<RouteAccounting, 'place' | 'costUnit' | 'generation'>

/** The audio a session is told to send and expect, by the name a live request gives it. */
const AUDIO: Readonly<Record<string, Readonly<{ type: string; rate: number }>>> = {
  pcm16: { type: 'audio/pcm', rate: 24000 },
}
const APPEND: Readonly<Record<LiveCommand['use'], string>> = {
  directive: 'session.instructions.append',
  context: 'session.thinking.append',
  speak: 'session.commentary.append',
}
const ACCEPTED = new Set(Object.values(APPEND).map(type => `${type}ed`))

export const LIVE_CLOSE = Object.freeze({ type: 'session.close', event_id: 'close' })

export type LiveStart = Readonly<{
  model: string
  instructions: string
  history: LiveModelRequest['history']
  voice: string | null
  audio: string
  asks?: readonly LiveAsk[]
}>

type Who = LiveAsk['about']
/** The transcript of each side, by the type of its deltas upstream. */
const TRANSCRIPT: Readonly<Record<Who, string>> = {
  caller: 'session.input_transcript.delta',
  model: 'session.output_transcript.delta',
}
const WHO_OF: ReadonlyMap<unknown, Who> = new Map([
  [TRANSCRIPT.caller, 'caller'],
  [TRANSCRIPT.model, 'model'],
])

/** One trigger a side that is asked anything, on the deltas of its transcript; nothing when nothing is asked. */
function triggersOf(asks: readonly LiveAsk[] = []): Message {
  const triggers = (['caller', 'model'] as const).flatMap(who => {
    const questions = asks
      .filter(ask => ask.about === who)
      .map(({ name, instructions }) => ({ type: 'predicate', name, instructions }))
    if (questions.length === 0) return []
    return [{ type: 'decisions', event_type: TRANSCRIPT[who], decisions: { questions } }]
  })
  return triggers.length === 0 ? {} : { triggers }
}

/** A decision of the upstream on one delta of one side: which delta, and the answer to each question. */
export type LiveDecided = Readonly<{
  kind: 'decided'
  source: string
  who: Who
  answers: readonly Readonly<{ name: string; probability: number }>[]
}>
/** What one upstream message makes: the facts of the call, or a decision only the segments weigh. */
export type WireFact = LiveFact | LiveDecided

/** The role a message of the history is said as, and the type of its one text part. */
const OPENING: Readonly<Record<string, Readonly<{ role: string; part: string }>>> = {
  system_reminder: { role: 'developer', part: 'input_text' },
  user: { role: 'user', part: 'input_text' },
  assistant: { role: 'assistant', part: 'output_text' },
}

/** The input a session opens with; null when a message is not one text of a role a session takes. */
function inputOf(history: LiveStart['history']): readonly Message[] | null {
  const input: Message[] = []
  for (const message of history) {
    const said = OPENING[message.role]
    const [only, ...more] = message.blocks
    if (said === undefined || only?.kind !== 'text' || more.length > 0) return null
    input.push({
      type: 'message',
      role: said.role,
      content: [{ type: said.part, text: only.text }],
    })
  }
  return input
}

export function startMessage(
  start: LiveStart,
): Readonly<{ ok: Message }> | Readonly<{ failure: string }> {
  const format = AUDIO[start.audio]
  if (format === undefined) return { failure: 'request.media.audio' }
  const input = inputOf(start.history)
  if (input === null) return { failure: 'request.history' }
  const output = start.voice === null ? {} : { output: { voice: start.voice } }
  return {
    ok: {
      type: 'session.start',
      event_id: 'start',
      session: {
        model: start.model,
        instructions: start.instructions,
        ...(input.length === 0 ? {} : { input }),
        audio: { format, ...output },
        delegation: { type: 'client' },
        ...triggersOf(start.asks),
      },
    },
  }
}

const DEVICE_SHUT = Object.freeze({
  data_channel: Object.freeze({ allowed_client_events: [], allowed_server_events: [] }),
})

export function directSession(
  start: Omit<LiveStart, 'audio'>,
): Readonly<{ ok: Message }> | Readonly<{ failure: string }> {
  const input = inputOf(start.history)
  if (input === null) return { failure: 'request.history' }
  return {
    ok: {
      model: start.model,
      instructions: start.instructions,
      ...(input.length === 0 ? {} : { input }),
      ...(start.voice === null ? {} : { audio: { output: { voice: start.voice } } }),
      delegation: { type: 'client' },
      ...triggersOf(start.asks),
      client: DEVICE_SHUT,
    },
  }
}

/** The append a command is said as; null when its content is not all text, which no append carries. */
export function commandMessage(command: LiveCommand, id: ModelOperationId): Message | null {
  const parts: string[] = []
  for (const block of command.content) {
    if (block.kind !== 'text') return null
    parts.push(block.text)
  }
  return {
    type: APPEND[command.use],
    event_id: id,
    delegation_id: command.about,
    content: parts.join(''),
  }
}

export function mediaMessage(frame: MediaFrame): Message | null {
  if (frame.modality !== 'voice') return null
  return { type: 'session.input_audio.append', audio: Buffer.from(frame.bytes).toString('base64') }
}

const isRecord = (value: unknown): value is Message =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

function operationOf(value: unknown): ModelOperationId | null {
  if (typeof value !== 'string') return null
  const decoded = decodeModelOperationId(value)
  return 'ok' in decoded ? decoded.ok : null
}

function transcript(who: 'caller' | 'model', message: Message): readonly LiveFact[] {
  const { start_ms: startMs, end_ms: endMs, delta: text } = message
  if (!isCount(startMs) || !isCount(endMs) || typeof text !== 'string') return []
  return [{ kind: 'event', event: { t: 'transcript', who, startMs, endMs, text } }]
}

const isProbability = (value: unknown): value is number =>
  typeof value === 'number' && value >= 0 && value <= 1

function decided(message: Message): readonly WireFact[] {
  const { source_event_id: source, source_event_type: type, event } = message
  const who = WHO_OF.get(type)
  if (typeof source !== 'string' || who === undefined || !isRecord(event)) return []
  if (event.type !== 'decision.completed' || !isRecord(event.decision)) return []
  const given = event.decision.answers
  const answers = (Array.isArray(given) ? given : []).flatMap((item: unknown) =>
    isRecord(item) && typeof item.name === 'string' && isProbability(item.probability)
      ? [{ name: item.name, probability: item.probability }]
      : [],
  )
  return [{ kind: 'decided', source, who, answers }]
}

/** The identity the upstream gave a message, by which a decision names the delta it answers. */
export function deltaIdOf(message: unknown): string | null {
  return isRecord(message) && typeof message.event_id === 'string' ? message.event_id : null
}

function opened(message: Message): readonly LiveFact[] {
  const expires = isRecord(message.session) ? message.session.expires_at : undefined
  const expiresAt = isCount(expires) ? new Date(expires * 1000).toISOString() : null
  return [{ kind: 'opened', expiresAt }]
}

function delegation(message: Message): readonly LiveFact[] {
  const { offset_ms: offsetMs, delegation: created } = message
  if (!isCount(offsetMs) || !isRecord(created) || typeof created.id !== 'string') return []
  return [{ kind: 'event', event: { t: 'delegation', id: created.id, offsetMs } }]
}

function refused(message: Message): readonly LiveFact[] {
  const { error } = message
  if (!isRecord(error)) return []
  const id = operationOf(error.client_event_id)
  if (id === null || typeof error.message !== 'string') return []
  const code = typeof error.code === 'string' ? error.code : null
  const outcome: LiveCommandOutcome = { rejected: { code, message: error.message } }
  return [{ kind: 'command', id, outcome }]
}

function closed(message: Message, accounting: Accounting): readonly LiveFact[] {
  const seconds = isRecord(message.usage) ? message.usage.seconds : undefined
  if (!isCount(seconds)) return [{ kind: 'closed' }]
  const value: CallAccountReport = {
    usage: [{ name: 'session', state: 'known', lexeme: String(seconds), unit: 'second' }],
    cost: unreportedCost(accounting),
    trimmed: { state: 'unknown', unit: 'token' },
    place: accounting.place,
    duration: { state: 'unknown' },
    revision: '1',
  }
  return [{ kind: 'account', event: 'usage', value }, { kind: 'closed' }]
}

function audio(message: Message): readonly LiveFact[] {
  if (typeof message.delta !== 'string') return []
  const bytes = new Uint8Array(Buffer.from(message.delta, 'base64'))
  return [{ kind: 'media', frame: { modality: 'voice', bytes } }]
}

const READ: Readonly<
  Record<string, (message: Message, accounting: Accounting) => readonly WireFact[]>
> = {
  'session.started': opened,
  [TRANSCRIPT.caller]: message => transcript('caller', message),
  [TRANSCRIPT.model]: message => transcript('model', message),
  'session.delegation.created': delegation,
  'session.paused': () => [{ kind: 'event', event: { t: 'asleep', on: true } }],
  'session.resumed': () => [{ kind: 'event', event: { t: 'asleep', on: false } }],
  'session.output_audio.delta': audio,
  error: refused,
  'decision.event': decided,
  'session.closed': closed,
}

/** The facts one upstream message makes; a message the table does not know makes none. */
export function factsOf(message: unknown, accounting: Accounting): readonly WireFact[] {
  if (!isRecord(message) || typeof message.type !== 'string') return []
  if (ACCEPTED.has(message.type)) {
    const id = operationOf(message.client_event_id)
    return id === null ? [] : [{ kind: 'command', id, outcome: 'accepted' }]
  }
  return Object.hasOwn(READ, message.type) ? READ[message.type]!(message, accounting) : []
}
