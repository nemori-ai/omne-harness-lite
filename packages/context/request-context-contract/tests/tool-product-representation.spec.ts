import { describe, expect, it } from 'vitest'
import { judgeMessage, type Message } from '@omne-harness/message'
import {
  chooseRepresentations,
  nativeRequirement,
  type NativeCapability,
  type RepresentationResult,
} from '@omne-harness/request-context-contract'
import { createScriptedRepresentationPolicy } from '@omne-harness/request-context-contract/testing'

type Chosen = Extract<RepresentationResult, { kind: 'chosen' }>

const visibility = { toHuman: true, toModel: true }
const refTo = (key: string, mediaType: string) => ({
  storage: 'local',
  key,
  mediaType,
  bytes: '11',
  digest: `sha256:${key}`,
})
const media = {
  image: (id: string) => ({
    kind: 'image',
    id,
    visibility,
    ref: refTo(`k-${id}`, 'image/png'),
    transcript: null,
  }),
  voice: (id: string) => ({
    kind: 'voice',
    id,
    visibility,
    ref: refTo(`k-${id}`, 'audio/wav'),
    transcript: null,
  }),
  video: (id: string) => ({
    kind: 'file',
    id,
    visibility,
    ref: refTo(`k-${id}`, 'video/mp4'),
    transcript: null,
  }),
  pdf: (id: string) => ({
    kind: 'file',
    id,
    visibility,
    ref: refTo(`k-${id}`, 'application/pdf'),
    transcript: null,
  }),
}
const KINDS = Object.keys(media) as (keyof typeof media)[]
const result = (id: string) => ({ kind: 'tool_result', id, visibility, callId: 'c1' })
const words = (id: string, text = 'look') => ({ kind: 'text', id, visibility, text })

const ID = 'msg_0123456789abcdefghjkmn'
function message(blocks: unknown[], n: number, role = 'user'): Message {
  const judged = judgeMessage({ id: `${ID}${String(n).padStart(3, '0')}`, role, blocks })
  if (!('ok' in judged)) throw new Error(`the fixture is no message: ${judged.rejected}`)
  return judged.ok
}
const returned = (kind: keyof typeof media) =>
  message([result('r'), words('h', 'done'), media[kind]('m')], 1, 'tool')
const sent = (kind: keyof typeof media) => message([words('b'), media[kind]('m')], 0)

const TEXT: NativeCapability = { input: ['text'] }
const VISION: NativeCapability = { input: ['text', 'image'] }
const HEARING: NativeCapability = { input: ['text', 'voice'] }
const ALL: NativeCapability = { input: ['text', 'image', 'voice'] }
const CAPABILITIES = [TEXT, VISION, HEARING, ALL]
const WIDER: readonly (readonly [NativeCapability, NativeCapability])[] = [
  [TEXT, VISION],
  [TEXT, HEARING],
  [TEXT, ALL],
  [VISION, ALL],
  [HEARING, ALL],
]

const policy = createScriptedRepresentationPolicy()
const choose = (capability: NativeCapability, messages: Message[]) =>
  chooseRepresentations({ messages, capability, policy })
function chosen(answer: RepresentationResult): Chosen {
  if (answer.kind !== 'chosen') throw new Error(`not chosen: ${JSON.stringify(answer)}`)
  return answer
}
const choiceOf = (answer: Chosen) => answer.choices.find(each => each.block === 'm')?.choice
const RANK: Readonly<Record<string, number>> = {
  original: 0,
  derived: 1,
  transcript: 2,
  'media-note': 3,
}

describe('media a tool returned never stops a model (I-8)', () => {
  it('has a choice for every kind of medium and every model', () => {
    for (const kind of KINDS)
      for (const capability of CAPABILITIES)
        expect(
          choose(capability, [returned(kind)]).kind,
          `${kind} ${JSON.stringify(capability)}`,
        ).toBe('chosen')
  })

  it('puts a note in place of what the model takes in no form, naming it', () => {
    const answer = chosen(choose(TEXT, [returned('image')]))
    expect(choiceOf(answer)).toBe('media-note')
    const texts = (answer.messages[0]?.blocks ?? []).flatMap(block =>
      'kind' in block && block.kind === 'text' ? [block.text] : [],
    )
    expect(
      texts.some(text => text.includes('"key":"k-m"') && text.includes('does not take images')),
    ).toBe(true)
  })

  it('gives a model that takes more never a worse choice', () => {
    for (const kind of KINDS)
      for (const [narrow, wide] of WIDER) {
        const before = RANK[choiceOf(chosen(choose(narrow, [returned(kind)]))) ?? ''] ?? 9
        const after = RANK[choiceOf(chosen(choose(wide, [returned(kind)]))) ?? ''] ?? 9
        expect(after, `${kind}`).toBeLessThanOrEqual(before)
      }
  })

  it('adds nothing to the native requirement of a history', () => {
    const history = [message([words('b')], 0), returned('image'), returned('voice')]
    expect(nativeRequirement(history).modalities).toEqual([])
  })
})

describe('media a person sent still stops a model that takes it in no form', () => {
  it('names the block', () => {
    const asked = sent('image')
    expect(choose(TEXT, [asked])).toEqual({
      kind: 'unavailable',
      reason: 'modality',
      message: asked.id,
      block: 'm',
    })
  })

  it('stays in the native requirement', () => {
    expect(nativeRequirement([sent('voice')]).modalities).toEqual(['voice'])
  })
})
