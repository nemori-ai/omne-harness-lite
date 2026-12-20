import { describe, expect, it } from 'vitest'
import { judgeMessage, type Message } from '@omne-harness/message'
import {
  chooseRepresentations,
  heardBlocks,
  project,
  type NativeCapability,
  type RepresentationResult,
} from '@omne-harness/request-context-contract'
import { createScriptedRepresentationPolicy } from '@omne-harness/request-context-contract/testing'
import { prefixReason } from '../src/assembly-coverage.js'
import type { AdoptedRequestFact, RepresentationChoice } from '../src/values.js'
import { callId, epoch, rowWith, tenant, tenantOf } from './fixtures.js'

type Chosen = Extract<RepresentationResult, { kind: 'chosen' }>
const visibility = { toHuman: true, toModel: true }
const refTo = (key: string, mediaType: string) => ({
  storage: 'local',
  key,
  mediaType,
  bytes: '15500000',
  digest: `sha256:${key}`,
})
const TAKE = refTo('k-take', 'audio/wav')
const WRITTEN = `{"storage":"local","key":"k-take","mediaType":"audio/wav","bytes":"15500000","digest":"sha256:k-take"}`
const words = (id: string, text = 'listen') => ({ kind: 'text', id, visibility, text })
const sound = (id: string, ref = TAKE) => ({ kind: 'voice', id, visibility, ref, transcript: null })
const sliced = (id: string) => ({
  ...sound(id),
  slice: { of: refTo('k-film', 'video/mp4'), at: { start: 0, end: 8 } },
})
const clip = (id: string) => ({
  kind: 'file',
  id,
  visibility,
  ref: refTo('k-clip', 'video/mp4'),
  transcript: null,
})
const result = (id: string) => ({ kind: 'tool_result', id, visibility, callId: 'c1' })

const ID = 'msg_0123456789abcdefghjkmn'
function message(blocks: unknown[], n: number, role = 'tool'): Message {
  const judged = judgeMessage({ id: `${ID}${String(n).padStart(3, '0')}`, role, blocks })
  if (!('ok' in judged)) throw new Error(`the fixture is no message: ${judged.rejected}`)
  return judged.ok
}
const reply = (n: number) => message([words(`a${String(n)}`, 'heard it')], n, 'assistant')

const HEARING: NativeCapability = { input: ['text', 'voice'] }
const ALL: NativeCapability = { input: ['text', 'image', 'voice'] }
const policy = createScriptedRepresentationPolicy()
const choose = (capability: NativeCapability, messages: Message[], heard = [] as const) =>
  chooseRepresentations({ messages, capability, policy, heard })
function chosen(answer: RepresentationResult): Chosen {
  if (answer.kind !== 'chosen') throw new Error(`not chosen: ${JSON.stringify(answer)}`)
  return answer
}
const choiceOf = (answer: Chosen, block: string) =>
  answer.choices.find(each => each.block === block)?.choice
const textsOf = (answer: Chosen, at = 0) =>
  (answer.messages[at]?.blocks ?? []).flatMap(block =>
    'kind' in block && block.kind === 'text' ? [block.text] : [],
  )
const at = (m: Message, block: string) => ({ message: m.id, block }) as never

describe('a sound a tool gave back that the model has heard is left out with a way back (#2380)', () => {
  const taken = message([result('r'), sound('v1')], 1)

  it('goes as itself until it is heard, then as one line naming it and how to hear it again', () => {
    for (const capability of [HEARING, ALL]) {
      expect(choiceOf(chosen(choose(capability, [taken])), 'v1')).toBe('original')
      const answer = chosen(choose(capability, [taken], [at(taken, 'v1')] as never))
      expect(choiceOf(answer, 'v1')).toBe('heard-note')
      expect(textsOf(answer)).toEqual([
        `[The sound ${WRITTEN} that came back here was heard earlier and is left out here; name this reference in a tool call to hear it again.]`,
      ])
      expect(answer.modality?.modalities ?? []).not.toContain('voice')
    }
  })

  it('keeps what a person sent, a slice, a video, and a new block that opens the same sound again', () => {
    const said = message([sound('p1')], 0, 'user')
    const cut = message([result('r'), sliced('s1')], 2)
    const film = message([result('r'), clip('f1')], 3)
    const again = message([result('r'), sound('v2')], 4)
    const listed = [at(said, 'p1'), at(cut, 's1'), at(film, 'f1'), at(taken, 'v1')]
    const answer = chosen(choose(ALL, [said, taken, cut, film, again], listed as never))
    expect(choiceOf(answer, 'p1')).toBe('original')
    expect(choiceOf(answer, 's1')).toBe('original')
    expect(choiceOf(answer, 'f1')).toBe('original')
    expect(choiceOf(answer, 'v1')).toBe('heard-note')
    expect(choiceOf(answer, 'v2')).toBe('original')
  })

  it('chooses again for the same frozen message once it is heard', () => {
    const frozen = message([result('r'), sound('v1')], 5)
    expect(choiceOf(chosen(choose(HEARING, [frozen])), 'v1')).toBe('original')
    expect(choiceOf(chosen(choose(HEARING, [frozen], [at(frozen, 'v1')] as never)), 'v1')).toBe(
      'heard-note',
    )
    expect(choiceOf(chosen(choose(HEARING, [frozen])), 'v1')).toBe('original')
  })
})

describe('what proves a sound heard: the adopted request sent it as itself and its call answered (I-1)', () => {
  const asked = message([words('u', 'listen')], 0, 'user')
  const taken = message([result('r'), sound('v1')], 1)
  const picture = message(
    [result('r'), { ...sound('i1'), kind: 'image', ref: refTo('k-pic', 'image/png') }],
    2,
  )
  const sent = (
    block: string,
    m: Message,
    choice: RepresentationChoice['choice'],
    mediaType: string,
  ) => ({ message: m.id, block, choice, source: null, mediaType }) as RepresentationChoice
  const ORIGINAL = sent('v1', taken, 'original', 'audio/wav')
  const fact = (
    representations: readonly RepresentationChoice[],
    extra: Partial<AdoptedRequestFact> = {},
    prefix: readonly Message[] = [asked, taken],
  ): AdoptedRequestFact =>
    ({
      coverage: { representations },
      call: { tenant, call: callId('heard') },
      continuation: { messagePrefix: prefix.map(each => each.id) },
      ...extra,
    }) as unknown as AdoptedRequestFact
  const history = (...after: readonly (Message | readonly [Message, string])[]) =>
    project(
      [asked, taken, ...after].map((each, i) =>
        Array.isArray(each)
          ? rowWith(i, each[0] as Message, { tenant, call: callId(each[1] as string) })
          : rowWith(i, each as Message),
      ),
      epoch,
    ).messages

  it('holds when a reply follows what the adopted request sent', () => {
    expect(heardBlocks(fact([ORIGINAL]), history(reply(10)), tenant)).toEqual([
      { message: taken.id, block: 'v1' },
    ])
    expect(heardBlocks(fact([ORIGINAL]), history([reply(10), 'heard']), tenant)).toHaveLength(1)
  })

  it('does not hold on an adoption alone, a reply naming another call, a reply inside the prefix, or no prefix', () => {
    expect(heardBlocks(fact([ORIGINAL]), history(), tenant)).toEqual([])
    expect(heardBlocks(fact([ORIGINAL]), history([reply(10), 'other']), tenant)).toEqual([])
    const answeredBefore = fact([ORIGINAL], {}, [asked, taken, reply(10)])
    expect(heardBlocks(answeredBefore, history(reply(10)), tenant)).toEqual([])
    expect(
      heardBlocks(fact([ORIGINAL], { continuation: null }), history(reply(10)), tenant),
    ).toEqual([])
    expect(heardBlocks(null, history(reply(10)), tenant)).toEqual([])
  })

  it('does not cross a tenant or a fork', () => {
    expect(heardBlocks(fact([ORIGINAL]), history(reply(10)), tenantOf('9'))).toEqual([])
    expect(heardBlocks(fact([ORIGINAL], { inherited: true }), history(reply(10)), tenant)).toEqual(
      [],
    )
  })

  it('counts sound only, and keeps a sound already heard even when the last call did not answer', () => {
    const image = sent('i1', picture, 'original', 'image/png')
    const carried = sent('v1', taken, 'heard-note', 'audio/wav')
    expect(heardBlocks(fact([image]), history(reply(10)), tenant)).toEqual([])
    expect(heardBlocks(fact([carried]), history(), tenant)).toEqual([
      { message: taken.id, block: 'v1' },
    ])
  })
})

describe('a request that leaves out a sound the adopted one sent names why its history changed in place', () => {
  const taken = message([result('r'), sound('v1')], 1)
  const choice = (block: string, kind: RepresentationChoice['choice']) =>
    ({
      message: taken.id,
      block,
      choice: kind,
      source: null,
      mediaType: 'audio/wav',
    }) as RepresentationChoice
  const SAME = { digest: 'same' }
  const inputWith = (representations: readonly RepresentationChoice[]) =>
    ({
      transition: null,
      alterations: [],
      selection: { recipient: { route: 'r', model: 'm' } },
      history: { epoch },
      adopted: {
        coverage: {
          model: { recipient: 'r/m' },
          tools: SAME,
          prompt: SAME,
          history: { epoch },
          representations,
        },
      },
    }) as never
  const prepared = { declarations: SAME, prompt: SAME, view: { compaction: null } } as never

  it('is media-heard when a block the adopted request sent as itself is now heard, and unchanged otherwise', () => {
    const before = [choice('v1', 'original')]
    expect(prefixReason(inputWith(before), prepared, [choice('v1', 'heard-note')])).toBe(
      'media-heard',
    )
    expect(prefixReason(inputWith(before), prepared, [choice('v1', 'original')])).toBe('unchanged')
    const carried = [choice('v1', 'heard-note')]
    expect(prefixReason(inputWith(carried), prepared, [choice('v1', 'heard-note')])).toBe(
      'unchanged',
    )
  })
})
