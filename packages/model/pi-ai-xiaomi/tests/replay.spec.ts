import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { LlmModelRequest } from '@omne-harness/model-contract'
import type { PiChatBinding } from '@omne-harness/pi-ai-transport'
import {
  checked,
  measured,
  recordedRequest,
  recordingOf,
  RECORDS,
  withBinding,
} from './support/requests.ts'

type Block = { kind: string; id?: string; payload?: JsonValue; callId?: string; text?: string }

function bodyOf(binding: PiChatBinding, request: LlmModelRequest) {
  const encoded = binding.encode({
    request,
    declaration: request.declarations[0],
    media: [],
    unaccepted: [],
  })
  if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded.failure))
  return { replayPrefix: encoded.ok.replayPrefix, body: JSON.parse(writeJsonText(encoded.ok.body)) }
}
const assistantOf = (body: { messages: { role: string; reasoning_details?: unknown }[] }) =>
  body.messages.find(message => message.role === 'assistant')

it.each(RECORDS)(
  'carries the real reasoning of $name back to its own scope, whatever the prefix, and to no other',
  record =>
    withBinding(checked(recordedRequest(record)), async binding => {
      const request = checked(recordedRequest(record))
      const facts = JSON.parse(readFileSync(join(recordingOf(record), 'facts.json'), 'utf8')) as {
        kind: string
        block?: Block
      }[]
      const blocks = facts.flatMap(fact =>
        fact.kind === 'block-seal' && fact.block ? [fact.block] : [],
      )
      const state = blocks.find(block => block.kind === 'reasoning_state')
      const call = blocks.find(block => block.kind === 'tool_call')
      const thinking = blocks.find(block => block.kind === 'thinking')
      if (
        state?.payload === undefined ||
        call?.callId === undefined ||
        thinking?.text === undefined
      )
        throw new Error('the recording has no sealed reasoning and tool call')
      const residue = JSON.parse(writeJsonText(state.payload))
      expect(residue.text).toMatchObject({ block: thinking.id, start: 0 })
      const native = { ...residue, text: thinking.text }
      const shown = { toModel: true, toHuman: true }
      const next = checked({
        ...request,
        messages: [
          ...request.messages,
          {
            id: 'msg_' + 'a'.repeat(22),
            role: 'assistant',
            blocks,
            replay: {
              scope: 'openrouter/' + record.name,
              format: binding.replayFormat,
              at: [blocks.indexOf(state)],
              prefix: bodyOf(binding, request).replayPrefix,
            },
          },
          {
            id: 'msg_' + 'b'.repeat(22),
            role: 'tool',
            blocks: [
              { kind: 'tool_result', id: 'result', visibility: shown, callId: call.callId },
              { kind: 'text', id: 'weather', visibility: shown, text: 'Lima: 19 degrees, sunny.' },
            ],
          },
        ],
      })
      const sent = bodyOf(binding, next).body
      expect(assistantOf(sent)?.reasoning_details).toEqual([native])
      expect(sent.messages.at(-1)).toMatchObject({ role: 'tool', tool_call_id: call.callId })
      expect(await measured(binding, next)).toMatchObject({
        failure: { kind: 'unavailable', diagnostic: 'reasoning-not-countable' },
      })
      const reprefixed = checked({
        ...next,
        system: [{ kind: 'text', id: 'changed', visibility: shown, text: 'A different prefix.' }],
      })
      expect(assistantOf(bodyOf(binding, reprefixed).body)?.reasoning_details).toEqual([native])
      const foreign = checked({
        ...next,
        messages: next.messages.map(message =>
          message.role === 'assistant'
            ? { ...message, replay: { ...message.replay, scope: 'openrouter/another-model' } }
            : message,
        ),
      })
      expect(assistantOf(bodyOf(binding, foreign).body)?.reasoning_details).toBeUndefined()
    }),
)

it.each(RECORDS)(
  'reads the terminal usage of the real stream of $name into its partitions',
  record => {
    const frames = readFileSync(join(recordingOf(record), 'stream.sse'), 'utf8')
      .split('\n')
      .filter(line => line.startsWith('data: {'))
      .map(line => JSON.parse(line.slice(6)) as { usage?: Record<string, unknown> })
    const usage = frames.findLast(frame => frame.usage)?.usage as
      | {
          prompt_tokens: number
          completion_tokens: number
          prompt_tokens_details: { cached_tokens: number; cache_write_tokens: number }
          completion_tokens_details: { reasoning_tokens: number }
        }
      | undefined
    if (usage === undefined) throw new Error('the recording has no terminal usage')
    const facts = JSON.parse(readFileSync(join(recordingOf(record), 'facts.json'), 'utf8')) as {
      kind: string
      value?: { usage?: unknown }
    }[]
    const account = facts.find(fact => fact.kind === 'account')
    const known = (name: string, value: number) => ({
      name,
      state: 'known',
      lexeme: String(value),
      unit: 'token',
    })
    const { cached_tokens: read, cache_write_tokens: write } = usage.prompt_tokens_details
    expect(account?.value?.usage).toEqual([
      known('input', usage.prompt_tokens - read - write),
      known('output', usage.completion_tokens),
      known('cache-read', read),
      known('cache-write', write),
      known('reasoning', usage.completion_tokens_details.reasoning_tokens),
    ])
  },
)
