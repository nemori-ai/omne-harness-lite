import { describe, expect, it } from 'vitest'
import { bindChatCompletions } from '../src/chat-completions/index.ts'
import type { PiChatBinding } from '../src/index.ts'
import { bindMessages } from '../src/messages/index.ts'
import { bindResponses } from '../src/responses/index.ts'
import {
  LIMITS,
  assembledOf,
  engineProbe,
  fixedRequest,
  message,
  pictureBlock,
  pictureRead,
  profileOf,
  supplierOf,
  testHooks,
  testMeter,
  testRecord,
} from './support/chat-record.ts'
import { messagesRecord } from './support/messages-record.ts'
import { responsesRecord } from './support/responses-record.ts'

type Declared = Readonly<{ requestBytes?: number; imageCount?: number; imageBytes?: number }>

function engines(declared: Declared) {
  const probe = engineProbe()
  const release = async () => {}
  const chat = testRecord()
  const messages = messagesRecord()
  const responses = responsesRecord()
  return [
    {
      name: 'chat-completions',
      record: chat,
      binding: bindChatCompletions({
        record: chat,
        supplier: supplierOf(chat),
        hooks: testHooks(probe),
        meter: testMeter(chat, probe),
        limits: LIMITS,
        ...declared,
        release,
      }),
    },
    {
      name: 'messages',
      record: messages,
      binding: bindMessages({
        record: messages,
        supplier: supplierOf(messages),
        meter: testMeter(messages, probe),
        limits: LIMITS,
        ...declared,
        release,
      }),
    },
    {
      name: 'responses',
      record: responses,
      binding: bindResponses({
        record: responses,
        supplier: supplierOf(responses),
        meter: testMeter(responses, probe),
        limits: LIMITS,
        ...declared,
        release,
      }),
    },
  ] as const
}

const declaredBy = (binding: PiChatBinding): Declared => ({
  ...(Object.hasOwn(binding, 'requestBytes') ? { requestBytes: binding.requestBytes } : {}),
  ...(Object.hasOwn(binding, 'imageCount') ? { imageCount: binding.imageCount } : {}),
})

describe('the limits a profile declares on one whole request, in every engine', () => {
  it('are carried by the binding as declared, and not at all when none is declared', () => {
    const both = { requestBytes: 31_000_000, imageCount: 30 }
    for (const { name, binding } of engines(both))
      expect([name, declaredBy(binding)]).toStrictEqual([name, both])
    for (const { name, binding } of engines({ imageCount: 2 }))
      expect([name, declaredBy(binding)]).toStrictEqual([name, { imageCount: 2 }])
    for (const { name, binding } of engines({}))
      expect([name, declaredBy(binding)]).toStrictEqual([name, {}])
  })

  it('leave the byte limit of one image where the profile set it', () => {
    const { reference } = pictureRead()
    for (const { name, binding } of engines({ imageBytes: 4_194_304 }))
      expect([name, binding.mediaLimits(reference)?.maxBytes]).toEqual([name, 4_194_304])
    for (const { name, binding } of engines({}))
      expect([name, binding.mediaLimits(reference)?.maxBytes]).toEqual([
        name,
        Number.MAX_SAFE_INTEGER,
      ])
  })

  it('count only the newest images the model takes, before any byte is read', () => {
    const other = (key: string) => ({
      ...pictureRead().reference,
      key,
      digest: key.padEnd(64, '0'),
    })
    const blocks = ['a', 'b', 'c'].map(key => pictureBlock(`p-${key}`, other(key)))
    const planned = (declared: Declared) =>
      engines(declared).map(({ name, record, binding }) => {
        const request = fixedRequest(record, { messages: [message('u1', 'user', blocks)] })
        const outcome = binding.rules.plan({
          profile: profileOf(record),
          supplier: request.suppliers[0],
          assembled: assembledOf(request),
        })
        if (!('ok' in outcome)) throw new Error(`${name}: ${JSON.stringify(outcome.failure)}`)
        return [name, outcome.ok.representation.media.map(fact => fact.reference.key)]
      })
    expect(planned({ imageCount: 2 })).toEqual([
      ['chat-completions', ['b', 'c']],
      ['messages', ['b', 'c']],
      ['responses', ['b', 'c']],
    ])
    expect(planned({})).toEqual([
      ['chat-completions', ['a', 'b', 'c']],
      ['messages', ['a', 'b', 'c']],
      ['responses', ['a', 'b', 'c']],
    ])
  })
})
