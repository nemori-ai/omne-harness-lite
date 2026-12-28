import { chatRequestOf } from './wire-request.ts'
import { interfacePath } from './wire.ts'

export type Speaker = 'system' | 'person' | 'reminder' | 'work' | 'assistant' | 'tool'

export type AskedCall = Readonly<{ id: string; tool: string; arguments: string }>
export type AskedMedia = Readonly<{
  kind: 'image' | 'file' | 'audio'
  url: string
  name?: string
  detail?: string
}>
export type Said = Readonly<{
  from: Speaker
  text: string
  texts: readonly string[]
  media: readonly AskedMedia[]
  calls: readonly AskedCall[]
  answers?: string
  carried: readonly string[]
}>
export type AskedTool = Readonly<{ name: string; description: string; parameters: unknown }>

/** One model request as a conversation: the same whatever interface it was sent on. */
export class Asked {
  readonly model: string
  readonly said: readonly Said[]
  readonly tools: readonly AskedTool[]
  readonly effort: string | null
  readonly #sent: string
  #transcript: string | undefined

  constructor(given: Readonly<Pick<Asked, 'model' | 'said' | 'tools' | 'effort'>>, sent = '') {
    this.model = given.model
    this.said = given.said
    this.tools = given.tools
    this.effort = given.effort
    this.#sent = sent
  }

  get transcript(): string {
    this.#transcript ??= this.said
      .flatMap(each => [
        ...(each.answers === undefined ? [] : [each.answers]),
        ...each.texts,
        ...each.calls.flatMap(call => [call.id, `${call.tool} ${call.arguments}`]),
      ])
      .join('\n')
    return this.#transcript
  }

  mentions(words: string): boolean {
    return this.transcript.includes(words)
  }

  /** Whether the words stand anywhere in the bytes sent: for what must not leave. */
  carries(words: string): boolean {
    return this.#sent.includes(words) || this.#sent.includes(JSON.stringify(words).slice(1, -1))
  }

  by(...speakers: readonly Speaker[]): readonly Said[] {
    return this.said.filter(each => speakers.includes(each.from))
  }

  get answered(): boolean {
    return this.said.some(each => each.from === 'tool')
  }

  /** The last thing said, past the notes of changed state the session puts after it. */
  get last(): Said | undefined {
    return this.said.findLast(each => !NOTES.some(words => each.text.startsWith(words)))
  }

  answerTo(call: string): string | undefined {
    return this.said.find(each => each.answers === call)?.text
  }

  get system(): string {
    return this.by('system')
      .map(each => each.text)
      .join('\n')
  }

  get media(): readonly AskedMedia[] {
    return this.said.flatMap(each => each.media)
  }

  tool(name: string): AskedTool | undefined {
    return this.tools.find(each => each.name === name)
  }
}

const WORK = [
  'Another agent dispatched one piece of work to you.',
  'Another agent handed this work over to this session.',
  'This session is forked from the dispatching session:',
]
const NOTES = [
  'Runtime context:',
  'Tools this session adopted after its tool declarations were fixed:',
]
const LATE_OUTCOME = /^The \S+(?: \S+)? call you made through Tools has ended\./u
const REMINDERS = [
  ...NOTES,
  'Your previous reply stopped at the ',
  'A goal was set;',
  'The goal of this session was resumed.',
  'You were about to stop, but ',
  'The background call ',
  'This is background call ',
  'The user stopped background call ',
  'Live call ',
  'A notification reached this session.',
  'The input source ',
  'Files you read or changed in this session were changed by others since.',
  'A compaction of this conversation was asked for.',
  'Your changes are not in the source yet: ',
  'The source changed where you changed it too: ',
  'What landed in the source was changed: ',
  'Your changes were not taken into the source: ',
]
const TAGGED = /^<system-reminder>\n([\s\S]*)\n<\/system-reminder>$/u

// Most interfaces send a reminder as a user message: the opening words tell who spoke, not the role.
function speakerOf(texts: readonly string[]): Speaker {
  const opening = texts[0] ?? ''
  if (WORK.some(words => opening.startsWith(words))) return 'work'
  const isReminder =
    LATE_OUTCOME.test(opening) || REMINDERS.some(words => opening.startsWith(words))
  return isReminder ? 'reminder' : 'person'
}

type ChatPart = Readonly<{
  type: string
  text?: string
  image_url?: Readonly<{ url: string; detail?: string }>
  file?: Readonly<{ filename?: string; file_data: string }>
  input_audio?: Readonly<{ data: string; format: string }>
}>
type ChatMessage = Readonly<{
  role: string
  content?: string | null | readonly ChatPart[]
  tool_call_id?: string
  tool_calls?: readonly Readonly<{
    id: string
    function: Readonly<{ name: string; arguments: string }>
  }>[]
  reasoning_details?: readonly Readonly<{ data?: string }>[]
}>
type ChatRequest = Readonly<{
  model?: string
  messages: readonly ChatMessage[]
  tools?: readonly Readonly<{
    function: Readonly<{ name: string; description?: string; parameters?: unknown }>
  }>[]
  reasoning?: Readonly<{ effort?: string }>
}>

function mediaOf(part: ChatPart): readonly AskedMedia[] {
  if (part.image_url !== undefined)
    return [
      {
        kind: 'image',
        url: part.image_url.url,
        ...(part.image_url.detail === undefined ? {} : { detail: part.image_url.detail }),
      },
    ]
  if (part.file !== undefined)
    return [
      {
        kind: 'file',
        url: part.file.file_data,
        ...(part.file.filename === undefined ? {} : { name: part.file.filename }),
      },
    ]
  if (part.input_audio !== undefined)
    return [
      {
        kind: 'audio',
        url: `data:audio/${part.input_audio.format};base64,${part.input_audio.data}`,
      },
    ]
  return []
}

function saidOf(message: ChatMessage, opens: boolean): Said {
  const { content } = message
  const parts: readonly ChatPart[] =
    typeof content === 'string' ? [{ type: 'text', text: content }] : (content ?? [])
  const texts = parts.flatMap(part =>
    part.text === undefined ? [] : [TAGGED.exec(part.text)?.[1] ?? part.text],
  )
  const from =
    message.role === 'assistant' || message.role === 'tool'
      ? message.role
      : opens && message.role !== 'user'
        ? 'system'
        : speakerOf(texts)
  return {
    from,
    text: texts.join('\n'),
    texts,
    media: parts.flatMap(mediaOf),
    calls: (message.tool_calls ?? []).map(call => ({
      id: call.id,
      tool: call.function.name,
      arguments: call.function.arguments,
    })),
    ...(message.tool_call_id === undefined ? {} : { answers: message.tool_call_id }),
    carried: (message.reasoning_details ?? []).flatMap(each =>
      each.data === undefined ? [] : [each.data],
    ),
  }
}

// Two interfaces send the pictures of tool results in a user message after them.
function withPictures(said: readonly Said[]): readonly Said[] {
  const out: Said[] = []
  for (const each of said) {
    const before = out.at(-1)
    if (each.from === 'person' && each.texts.length === 0 && before?.from === 'tool')
      out[out.length - 1] = { ...before, media: [...before.media, ...each.media] }
    else out.push(each)
  }
  return out
}

function jsonOf(raw: string): unknown {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** `posted` is the JSON of a request that is no conversation: an image, a video job, a decision. */
export function askedIn(
  path: string,
  raw: string,
): Readonly<{ asked: Asked; posted: Readonly<Record<string, unknown>> | null }> {
  const read = jsonOf(raw)
  const chat = isRecord(read) ? jsonOf(chatRequestOf(interfacePath(path, raw), raw)) : null
  if (!isRecord(chat) || !Array.isArray(chat['messages'])) {
    const posted = isRecord(read) ? read : null
    const model = typeof posted?.['model'] === 'string' ? posted['model'] : 'm'
    return { asked: new Asked({ model, said: [], tools: [], effort: null }, raw), posted }
  }
  const request = chat as unknown as ChatRequest
  return {
    asked: new Asked(
      {
        model: request.model ?? 'm',
        said: withPictures(request.messages.map((message, at) => saidOf(message, at === 0))),
        tools: (request.tools ?? []).map(({ function: tool }) => ({
          name: tool.name,
          description: tool.description ?? '',
          parameters: tool.parameters,
        })),
        effort: request.reasoning?.effort ?? null,
      },
      raw,
    ),
    posted: null,
  }
}
