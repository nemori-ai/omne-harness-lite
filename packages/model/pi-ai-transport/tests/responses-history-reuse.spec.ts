import { writeJsonText } from '@omne-harness/json-text'
import type { LlmModelRequest } from '@omne-harness/model-contract'
import { judgeModelMessage } from '@omne-harness/model-contract/provider'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { bindResponses } from '../src/responses/index.ts'
import {
  LIMITS,
  callBlock,
  engineProbe,
  fixedRequest,
  imageBlock,
  message,
  resultBlock,
  supplierOf,
  testMeter,
  textBlock,
  tool,
} from './support/chat-record.ts'
import { responsesRecord } from './support/responses-record.ts'

// A request whose earlier messages were projected before is projected as if anew, and the work
// for it does not grow with those earlier messages.

afterEach(() => {
  vi.restoreAllMocks()
})

function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1_664_525 + 1_013_904_223) >>> 0
    return state / 2 ** 32
  }
}

function conversation(next: () => number, length: number): unknown[] {
  const out: unknown[] = []
  let count = 0
  const id = (): string => `m${(count += 1)}`
  while (out.length < length) {
    const roll = next()
    if (roll < 0.3) out.push(message(id(), 'user', [textBlock('b1', `ask ${count}`)]))
    else if (roll < 0.4) out.push(message(id(), 'system_reminder', [textBlock('b1', `n${count}`)]))
    else {
      const calls = Array.from({ length: Math.floor(next() * 3) }, (_, at) => `call-${count}-${at}`)
      const blocks = calls.map((call, at) =>
        callBlock(`c${at}`, call, at % 2 ? 'read.file' : 'look'),
      )
      out.push(message(id(), 'assistant', [textBlock('t', `answer ${count}`), ...blocks]))
      for (const call of calls) {
        const picture = next() < 0.3 ? [imageBlock('i')] : []
        out.push(message(id(), 'tool', [resultBlock('r', call), textBlock('o', call), ...picture]))
      }
    }
  }
  return out
}

const record = responsesRecord()
const binding = bindResponses({
  record,
  supplier: supplierOf(record),
  meter: testMeter(record, engineProbe()),
  limits: LIMITS,
  release: async () => {},
})
const TOOLS = [tool('look'), tool('read.file')]

function judged(messages: readonly unknown[]): readonly unknown[] {
  return messages.map(each => {
    const done = judgeModelMessage(each)
    if (!('ok' in done)) throw new Error('test message refused')
    return done.ok
  })
}

function encoded(request: LlmModelRequest): unknown {
  const outcome = binding.encode({
    request,
    media: [],
    declaration: request.declarations[0],
    unaccepted: [],
  })
  if (!('ok' in outcome)) return outcome
  const { body, ...rest } = outcome.ok
  return { text: writeJsonText(body), ...rest }
}

const requestOf = (messages: readonly unknown[]) =>
  fixedRequest(record, { messages, tools: TOOLS, system: [textBlock('s', 'be brief')] })

describe('a history projected before', () => {
  it('is projected as the same messages anew would be, at every length', () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const next = random(seed)
      const log = judged(conversation(next, 4 + Math.floor(next() * 24)))
      for (let length = 1; length <= log.length; length += 1) {
        const kept = log.slice(0, length)
        expect(encoded(requestOf(kept))).toEqual(encoded(requestOf(structuredClone(kept))))
      }
    }
  })

  it('does not take an earlier message as the same one when it is a different message', () => {
    const log = judged(conversation(random(3), 12))
    encoded(requestOf(log))
    const changed = structuredClone(log) as { blocks: { text?: string }[] }[]
    const first = changed[0]?.blocks[0]
    if (first !== undefined) first.text = 'something else'
    const again = encoded(requestOf(judged(changed)))
    expect(again).toEqual(encoded(requestOf(structuredClone(changed))))
    expect(JSON.stringify(again)).toContain('something else')
  })

  it('costs the same to extend by one message, however long it is', () => {
    const log = judged(conversation(random(11), 200))
    const work = (length: number): number => {
      encoded(requestOf(log.slice(0, length - 1)))
      const request = requestOf(log.slice(0, length))
      const entries = vi.spyOn(Object, 'entries')
      encoded(request)
      const calls = entries.mock.calls.length
      entries.mockRestore()
      return calls
    }
    const short = work(log.findIndex((each, at) => at > 20 && isUser(each)) + 1)
    const long = work(log.findIndex((each, at) => at > 180 && isUser(each)) + 1)
    expect(long).toBe(short)
  })
})

function isUser(value: unknown): boolean {
  return (value as { role?: string }).role === 'user'
}
