import { writeJsonText } from '@omne-harness/json-text'
import type { LlmModelRequest } from '@omne-harness/model-contract'
import { judgeModelMessage } from '@omne-harness/model-contract/provider'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ContentBlock } from '@omne-harness/content-block'
import { bindChatCompletions } from '../src/chat-completions/index.ts'
import type { PiChatBinding } from '../src/index.ts'
import { MEDIA_OMITTED_TEXT } from '../src/media-fit.ts'
import { bindMessages } from '../src/messages/index.ts'
import { sealThinking } from '../src/messages/reasoning.ts'
import { bindResponses } from '../src/responses/index.ts'
import {
  FORMAT,
  LIMITS,
  SCOPE,
  callBlock,
  engineProbe,
  fixedRequest,
  imageBlock,
  message,
  PICTURE_BYTES,
  pictureBlock,
  pictureRead,
  resultBlock,
  stateBlock,
  supplierOf,
  testHooks,
  testMeter,
  testRecord,
  textBlock,
  thinkingBlock,
  tool,
  type EngineProbe,
} from './support/chat-record.ts'
import { messagesRecord } from './support/messages-record.ts'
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

function signed(id: string, said: readonly unknown[]): unknown {
  const thought = `plan ${id}`
  const state = sealThinking([{ type: 'thinking', thinking: thought, signature: `sig ${id}` }], [])
  const blocks = [thinkingBlock('k', thought), ...said, stateBlock('s', state)]
  return message(id, 'assistant', blocks, {
    replay: { scope: SCOPE, format: FORMAT, at: [blocks.length - 1] },
  })
}

function conversation(next: () => number, length: number, pictures = 0.3): unknown[] {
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
      const said = [textBlock('t', `answer ${count}`), ...blocks]
      out.push(next() < 0.5 ? message(id(), 'assistant', said) : signed(id(), said))
      for (const call of calls) {
        const picture = next() < pictures ? [imageBlock('i')] : []
        out.push(message(id(), 'tool', [resultBlock('r', call), textBlock('o', call), ...picture]))
      }
    }
  }
  return out
}

type Engine = Readonly<{
  record: Parameters<typeof supplierOf>[0]
  binding: PiChatBinding
  probe: EngineProbe
}>

const CACHE = { kind: 'explicit', ttl: '5m' } as const

function engineOf(name: string): Engine {
  const probe = engineProbe()
  const common = { limits: LIMITS, release: async () => {} }
  if (name === 'responses') {
    const record = responsesRecord()
    const [supplier, meter] = [supplierOf(record), testMeter(record, probe)]
    return { record, probe, binding: bindResponses({ ...common, record, supplier, meter }) }
  }
  if (name === 'messages') {
    const base = messagesRecord()
    const record = messagesRecord({
      wire: { ...base.wire, cache: CACHE },
      replay: { ...base.replay, binding: 'none' },
    })
    const [supplier, meter] = [supplierOf(record), testMeter(record, probe)]
    return { record, probe, binding: bindMessages({ ...common, record, supplier, meter }) }
  }
  const base = testRecord()
  const record = testRecord({ wire: { ...base.wire, cache: CACHE } })
  const [supplier, meter] = [supplierOf(record), testMeter(record, probe)]
  const hooks = testHooks(probe)
  return {
    record,
    probe,
    binding: bindChatCompletions({ ...common, record, supplier, meter, hooks }),
  }
}

const TOOLS = [tool('look'), tool('read.file')]

function judged(messages: readonly unknown[]): readonly unknown[] {
  return messages.map(each => {
    const done = judgeModelMessage(each)
    if (!('ok' in done)) throw new Error('test message refused')
    return done.ok
  })
}

function encoded({ binding, probe }: Engine, request: LlmModelRequest, resent = false): unknown {
  const first = request.messages.find(each => each.role === 'assistant')
  probe.views.length = 0
  const outcome = binding.encode({
    request,
    media: [],
    declaration: request.declarations[0],
    unaccepted: resent && first !== undefined ? [first.id] : [],
  })
  const views = structuredClone(probe.views)
  if (!('ok' in outcome)) return { outcome, views }
  const { body, ...rest } = outcome.ok
  return { text: writeJsonText(body), views, ...rest }
}

const requestOf = ({ record }: Engine, messages: readonly unknown[]) =>
  fixedRequest(record, { messages, tools: TOOLS, system: [textBlock('s', 'be brief')] })

describe.each(['messages', 'chat-completions', 'responses'])(
  'a history the %s interface projected before',
  name => {
    it('is projected as the same messages anew would be, at every length, resent or not', () => {
      const engine = engineOf(name)
      let sent = 0
      for (let seed = 1; seed <= 40; seed += 1) {
        const next = random(seed)
        const log = judged(conversation(next, 4 + Math.floor(next() * 24)))
        for (let length = 1; length <= log.length; length += 1) {
          const kept = log.slice(0, length)
          for (const resent of [false, true]) {
            const again = encoded(engine, requestOf(engine, kept), resent)
            const anew = encoded(engine, requestOf(engine, structuredClone(kept)), resent)
            expect(again).toEqual(anew)
            if (typeof (again as { text?: unknown }).text === 'string') sent += 1
          }
        }
      }
      expect(sent).toBeGreaterThan(200)
    })

    it('does not take an earlier message as the same one when it is a different message', () => {
      const engine = engineOf(name)
      const log = judged([message('m0', 'user', [textBlock('b1', 'ask')])])
      encoded(engine, requestOf(engine, log))
      const changed = structuredClone(log) as { blocks: { text?: string }[] }[]
      const first = changed[0]?.blocks[0]
      if (first !== undefined) first.text = 'something else'
      const again = encoded(engine, requestOf(engine, judged(changed)))
      expect(again).toEqual(encoded(engine, requestOf(engine, structuredClone(changed))))
      expect(JSON.stringify(again)).toContain('something else')
    })

    it('reads a message nobody judged anew each time, for it may have changed', () => {
      const engine = engineOf(name)
      const said = { ...(textBlock('b1', 'ask') as { text: string }) }
      const request = {
        ...requestOf(engine, [message('m0', 'user', [textBlock('b1', 'ask')])]),
        messages: [message('m0', 'user', [said])],
      } as unknown as LlmModelRequest
      encoded(engine, request)
      said.text = 'something else'
      expect(JSON.stringify(encoded(engine, request))).toContain('something else')
    })

    it('puts in a picture as each request reads it: its bytes once, words in its place once it is left out', () => {
      const engine = engineOf(name)
      const picture = pictureBlock('p1') as ContentBlock
      const request = requestOf(
        engine,
        judged([message('m0', 'user', [picture, textBlock('b1', 'see')])]),
      )
      const block = request.messages[0]!.blocks[0] as ContentBlock
      const text = (
        media: Parameters<PiChatBinding['encode']>[0]['media'],
        omitted?: Set<ContentBlock>,
      ) => {
        const outcome = engine.binding.encode({
          request,
          media,
          declaration: request.declarations[0],
          unaccepted: [],
          ...(omitted === undefined ? {} : { omitted }),
        })
        if (!('ok' in outcome)) throw new Error(JSON.stringify(outcome.failure))
        return writeJsonText(outcome.ok.body)
      }
      const bytes = Buffer.from(PICTURE_BYTES).toString('base64')
      expect(text([pictureRead()])).toContain(bytes)
      const left = text([], new Set([block]))
      expect(left).not.toContain(bytes)
      expect(left).toContain(MEDIA_OMITTED_TEXT)
    })

    it('tells two answers to the same calls apart when only the later one differs', () => {
      const engine = engineOf(name)
      const [ask, first, one, two, next] = judged([
        message('a', 'assistant', [
          callBlock('c0', 'call-0', 'look'),
          callBlock('c1', 'call-1', 'look'),
        ]),
        message('r0', 'tool', [resultBlock('r', 'call-0'), textBlock('o', 'same')]),
        message('r1', 'tool', [resultBlock('r', 'call-1'), textBlock('o', 'first way')]),
        message('r1', 'tool', [resultBlock('r', 'call-1'), textBlock('o', 'other way')]),
        // The last turn carries the cache mark and is written anew, so one more follows the answers.
        message('u', 'user', [textBlock('b', 'go on')]),
      ])
      const sent = (last: unknown) =>
        JSON.stringify(encoded(engine, requestOf(engine, [ask, first, last, next])))
      expect(sent(one)).toContain('first way')
      expect(sent(two)).toContain('other way')
      expect(sent(two)).not.toContain('first way')
    })

    it('costs the same to extend by one message, however long it is', () => {
      const engine = engineOf(name)
      const log = judged(conversation(random(11), 200, 0))
      const work = (length: number): number => {
        const before = encoded(engine, requestOf(engine, log.slice(0, length - 1)))
        expect(before).toHaveProperty('text')
        const request = requestOf(engine, log.slice(0, length))
        const entries = vi.spyOn(Object, 'entries')
        const done = encoded(engine, request)
        const calls = entries.mock.calls.length
        entries.mockRestore()
        expect(done).toHaveProperty('text')
        return calls
      }
      const at = (from: number) =>
        log.findIndex((_, index) => index > from && [index - 1, index].every(i => isUser(log[i]))) +
        1
      const short = work(at(20))
      expect(work(at(180))).toBe(short)
    })
  },
)

function isUser(value: unknown): boolean {
  return (value as { role?: string }).role === 'user'
}
