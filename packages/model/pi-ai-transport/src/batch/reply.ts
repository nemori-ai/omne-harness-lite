// A batch gives a reply whole, where the same interface streams it. It is cut here into the events its stream would
// have carried, so one decoder reads both and nothing after it can tell which way a reply came.
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { lexeme, list, object, text } from '../chat-completions/json.ts'
import type { EngineEndpoint } from '../config.ts'

type Members = Readonly<Record<string, JsonValue | undefined>>
type Cut = (reply: Members) => readonly JsonValue[]

export function membersOf(value: JsonValue | undefined): Members {
  return value?.kind === 'object'
    ? Object.fromEntries(value.entries.map(entry => [entry.key, entry.value]))
    : {}
}

export const itemsOf = (value: JsonValue | undefined): readonly JsonValue[] =>
  value?.kind === 'array' ? value.items : []

export const textOf = (value: JsonValue | undefined): string | null =>
  value?.kind === 'string' ? value.value : null

const at = (index: number): JsonValue => lexeme(String(index))

const event = (type: string, members: Members): JsonValue =>
  object({ type: text(type), ...members })

const cutChat: Cut = ({ model, provider, choices, usage }) => {
  const [first] = itemsOf(choices)
  const { message, finish_reason, native_finish_reason } = membersOf(first)
  const { reasoning, reasoning_details, content, refusal, tool_calls } = membersOf(message)
  const chunk = (delta: Members, end: Members = {}, tail: Members = {}): JsonValue =>
    object({
      model,
      provider,
      choices: list([object({ index: at(0), delta: object(delta), ...end })]),
      ...tail,
    })
  const calls = itemsOf(tool_calls).map((call, index) =>
    object({ index: at(index), ...membersOf(call) }),
  )
  return [
    chunk({ reasoning, reasoning_details }),
    chunk({ content, refusal }),
    ...(calls.length === 0 ? [] : [chunk({ tool_calls: list(calls) })]),
    chunk({}, { finish_reason, native_finish_reason }, { usage }),
  ]
}

const cutMessages: Cut = reply => {
  const { content, stop_reason, usage, ...head } = reply
  return [
    event('message_start', { message: object(head) }),
    ...itemsOf(content).flatMap((block, index) => {
      const { input, ...own } = membersOf(block)
      const place = { index: at(index) }
      const json = input === undefined ? [] : [text(writeJsonText(input))]
      return [
        event('content_block_start', { ...place, content_block: object(own) }),
        ...json.map(partial_json =>
          event('content_block_delta', {
            ...place,
            delta: object({ type: text('input_json_delta'), partial_json }),
          }),
        ),
        event('content_block_stop', place),
      ]
    }),
    event('message_delta', { delta: object({ stop_reason }), usage }),
    event('message_stop', {}),
  ]
}

function partsOf(item: Members, output_index: JsonValue): readonly JsonValue[] {
  const parts = itemsOf(item['content']).flatMap((part, index) => {
    const place = { output_index, content_index: at(index) }
    return [
      event('response.content_part.added', { ...place, part }),
      event('response.output_text.done', place),
      event('response.content_part.done', place),
    ]
  })
  return textOf(item['type']) === 'message' ? parts : []
}

function summaryOf(item: Members, output_index: JsonValue): readonly JsonValue[] {
  return itemsOf(item['summary']).flatMap((part, index) => {
    const place = { output_index, summary_index: at(index) }
    const said = membersOf(part)['text']
    return [
      event('response.reasoning_summary_part.added', place),
      ...(textOf(said) === ''
        ? []
        : [event('response.reasoning_summary_text.delta', { ...place, delta: said })]),
      event('response.reasoning_summary_text.done', { ...place, text: said }),
      event('response.reasoning_summary_part.done', place),
    ]
  })
}

const ENDED = new Set(['completed', 'incomplete'])

const cutResponse: Cut = reply => {
  const status = textOf(reply['status']) ?? ''
  return [
    event('response.created', {}),
    ...itemsOf(reply['output']).flatMap((item, index) => {
      const place = { output_index: at(index) }
      const own = membersOf(item)
      return [
        event('response.output_item.added', { ...place, item }),
        ...summaryOf(own, place.output_index),
        ...partsOf(own, place.output_index),
        event('response.output_item.done', { ...place, item }),
      ]
    }),
    event(`response.${ENDED.has(status) ? status : 'failed'}`, { response: object(reply) }),
  ]
}

const CUTS: Readonly<Record<EngineEndpoint, Cut>> = {
  'chat-completions': cutChat,
  messages: cutMessages,
  responses: cutResponse,
}

const reported = (value: JsonValue | undefined): boolean =>
  value !== undefined && value.kind !== 'null'

/** The events of a whole reply. A cost the reply does not carry is the one its batch reports: the batch holds only this request. */
export function eventsOf(
  endpoint: EngineEndpoint,
  reply: JsonValue,
  cost: JsonValue | undefined,
): readonly JsonValue[] {
  const members = membersOf(reply)
  const usage = membersOf(members['usage'])
  const whole =
    !reported(cost) || reported(usage['cost'])
      ? members
      : { ...members, usage: object({ ...usage, cost }) }
  return CUTS[endpoint](whole)
}
