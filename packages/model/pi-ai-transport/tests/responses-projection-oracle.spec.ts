import type { LlmModelRequest } from '@omne-harness/model-contract'
import { judgeModelMessage } from '@omne-harness/model-contract/provider'
import { describe, expect, it } from 'vitest'
import { recordAdoption } from '../src/family-table.ts'
import { mediaPending, mediaRead, type MediaView } from '../src/media.ts'
import { projectResponses, type ResponsesProjectionInput } from '../src/responses/projection.ts'
import { sealItems } from '../src/responses/reasoning.ts'
import type { ItemEntry } from '../src/responses/vocabulary.ts'
import {
  SCOPE,
  callBlock,
  fixedRequest,
  imageBlock,
  message,
  pictureBlock,
  pictureRead,
  resultBlock,
  stateBlock,
  supplierOf,
  textBlock,
  thinkingBlock,
  tool,
} from './support/chat-record.ts'
import { projectResponses as referenceProjection } from './support/responses-projection-reference.ts'
import { ITEMS_FORMAT, responsesRecord } from './support/responses-record.ts'

// The projection of the start of this line answers: a history projected message by message, with
// what each message adds kept, is projected as the whole history was before.

function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
}

const REASONING: ItemEntry = {
  type: 'reasoning',
  item: {
    kind: 'object',
    entries: [
      { key: 'encrypted_content', value: { kind: 'string', value: 'cipher' } },
      { key: 'id', value: { kind: 'string', value: 'rs_1' } },
      { key: 'summary', value: { kind: 'array', items: [] } },
      { key: 'type', value: { kind: 'string', value: 'reasoning' } },
    ],
  },
}

function assistant(next: () => number, id: string, calls: readonly string[]): unknown {
  const named = calls.map((call, at) =>
    callBlock(`c${at}`, call, at % 2 === 1 ? 'read.file' : 'look'),
  )
  if (next() < 0.5) return message(id, 'assistant', [textBlock('t', `answer ${id}`), ...named])
  const entries: ItemEntry[] = [
    REASONING,
    { type: 'message', id: `msg_${id}`, parts: 1, phase: 'commentary' },
    ...calls.map((call, at): ItemEntry => ({
      type: 'function_call',
      id: `fc_${id}_${at}`,
      callId: call,
    })),
  ]
  const blocks = [thinkingBlock('k', `plan ${id}`), textBlock('t', `answer ${id}`), ...named]
  return message(id, 'assistant', [...blocks, stateBlock('s', sealItems(entries, []))], {
    replay: { scope: SCOPE, format: ITEMS_FORMAT, at: [blocks.length] },
  })
}

function conversation(next: () => number, length: number): unknown[] {
  const out: unknown[] = []
  let count = 0
  const id = (): string => `m${(count += 1)}`
  while (out.length < length) {
    const roll = next()
    if (roll < 0.2) out.push(message(id(), 'user', [textBlock('b1', `ask ${count}`)]))
    else if (roll < 0.25)
      out.push(message(id(), 'user', [pictureBlock('p1'), textBlock('b2', 'see')]))
    else if (roll < 0.3) out.push(message(id(), 'user', [textBlock('b1', 'hidden', false)]))
    else if (roll < 0.35) out.push(message(id(), 'tool_internal', [textBlock('b1', 'internal')]))
    else if (roll < 0.4) out.push(message(id(), 'system_reminder', [textBlock('b1', `n${count}`)]))
    else if (roll < 0.43) out.push(message(id(), 'assistant', [textBlock('t', 'aside', false)]))
    else {
      const calls = Array.from({ length: Math.floor(next() * 3) }, (_, at) => `call-${count}-${at}`)
      out.push(assistant(next, id(), calls))
      for (const call of calls) {
        const pictures = Array.from({ length: Math.floor(next() * 3) }, (_, at) =>
          at === 1 ? pictureBlock(`i${at}`) : imageBlock(`i${at}`),
        )
        out.push(message(id(), 'tool', [resultBlock('r', call), textBlock('o', call), ...pictures]))
      }
    }
  }
  return out
}

const record = responsesRecord()
const adapter = recordAdoption(supplierOf(record).adoption.owner, record)
const TOOLS = [tool('look'), tool('read.file')]

function inputOf(
  request: LlmModelRequest,
  unaccepted: ReadonlySet<string>,
  media: () => MediaView = mediaPending,
): ResponsesProjectionInput {
  return {
    record,
    adapter,
    declaration: request.declarations[0] as ResponsesProjectionInput['declaration'],
    system: request.system,
    messages: request.messages,
    tools: request.tools,
    toolChoice: request.toolChoice,
    replayOff: request.replay === 'off',
    unaccepted: unaccepted as ResponsesProjectionInput['unaccepted'],
    media: media(),
  }
}

const MEDIA = [mediaPending, () => mediaRead([pictureRead()])]

const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

describe('the projection of a history, message by message', () => {
  it('is the projection the start of this line gives, at every length and resend', () => {
    for (let seed = 1; seed <= 30; seed += 1) {
      const next = random(seed)
      const log = conversation(next, 6 + Math.floor(next() * 20)).map(each => {
        const done = judgeModelMessage(each)
        if (!('ok' in done)) throw new Error('test message refused')
        return done.ok
      })
      for (let length = 1; length <= log.length; length += 1) {
        const request = fixedRequest(record, {
          messages: log.slice(0, length),
          tools: TOOLS,
          system: [textBlock('s', 'be brief')],
        })
        const assistants = request.messages.filter(each => each.role === 'assistant')
        for (const unaccepted of [
          new Set<string>(),
          new Set(assistants.slice(0, 1).map(each => each.id)),
        ])
          for (const media of MEDIA) {
            const [newInput, oldInput] = [
              inputOf(request, unaccepted, media),
              inputOf(request, unaccepted, media),
            ]
            expect(plain(projectResponses(newInput))).toEqual(plain(referenceProjection(oldInput)))
            expect(plain(newInput.media)).toEqual(plain(oldInput.media))
          }
      }
    }
  })

  it('projects a message the judge has not judged anew each time', () => {
    const said = { kind: 'text', id: 'b1', visibility: { toHuman: true, toModel: true }, text: 'a' }
    const request = fixedRequest(record, { tools: TOOLS })
    const input = (): ResponsesProjectionInput => ({
      ...inputOf(request, new Set()),
      messages: [message('u1', 'user', [said])] as ResponsesProjectionInput['messages'],
    })
    projectResponses(input())
    said.text = 'changed'
    const again = plain(projectResponses(input()))
    expect(again).toEqual(plain(referenceProjection(input())))
    expect(JSON.stringify(again)).toContain('changed')
  })
})
