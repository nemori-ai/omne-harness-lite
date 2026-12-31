import { describe, expect, it, vi } from 'vitest'
import {
  isModelKind,
  KIND_TRAITS,
  LIVE_REPRESENTATION,
  MODEL_KINDS,
  type LiveModelRequest,
} from '../src/index.ts'
import {
  judgeFixedModelRequest,
  messagesWitness,
  requestHead,
  requestRepresentation,
} from '../src/provider/index.ts'
import { request } from './scripted-support.ts'

describe('the kinds of model', () => {
  it('are a closed set, and each has its traits', () => {
    expect(MODEL_KINDS).toEqual(['llm', 'decisions', 'live', 'generation', 'embedding', 'rerank'])
    expect(Object.keys(KIND_TRAITS).sort()).toEqual([...MODEL_KINDS].sort())
    expect(MODEL_KINDS.every(isModelKind)).toBe(true)
    expect(isModelKind('image')).toBe(false)
  })

  it('only a live call takes input while it runs, and it is metered in seconds', () => {
    expect(KIND_TRAITS.live).toEqual({ input: true, usage: 'second' })
    expect(KIND_TRAITS.llm).toEqual({ input: false, usage: 'token' })
    expect(KIND_TRAITS.decisions).toEqual({ input: false, usage: 'token' })
    expect(KIND_TRAITS.generation).toEqual({ input: false, usage: 'upstream' })
    expect(KIND_TRAITS.embedding).toEqual({ input: false, usage: 'token' })
    expect(KIND_TRAITS.rerank).toEqual({ input: false, usage: 'upstream' })
  })
})

describe('the model kind of a fixed request', () => {
  it('is kept as written, and decides which members the request has', () => {
    expect(judgeFixedModelRequest(request)).toMatchObject({ ok: { kind: 'llm' } })
    const { profile, suppliers, fallback, retryPolicy, source } = request
    const ask = { state: 'text', questions: { Q: { type: 'noul' } } }
    const decision = { kind: 'decisions', profile, suppliers, fallback, retryPolicy, source, ask }
    expect(judgeFixedModelRequest(decision)).toEqual({ ok: decision })
    expect(judgeFixedModelRequest({ ...request, kind: 'decisions' })).toEqual({
      failure: { field: '', reason: 'unknown-field' },
    })
    expect(judgeFixedModelRequest({ ...request, kind: 'live' })).toEqual({
      failure: { field: '', reason: 'unknown-field' },
    })
  })

  it('a live request is judged like any request, with the modalities it takes, its instructions, history, voice and media', () => {
    const { profile, suppliers, fallback, retryPolicy, source } = request
    const live = {
      kind: 'live',
      profile,
      suppliers,
      fallback,
      retryPolicy,
      source,
      input: ['text', 'voice'],
      instructions: 'Answer the caller briefly.',
      history: [],
      voice: null,
      media: { via: 'link', audio: 'pcm16' },
    }
    expect(judgeFixedModelRequest(live)).toEqual({ ok: live })
    const standing = { ...live, voice: 'marin', standby: { idleSeconds: '30' } }
    expect(judgeFixedModelRequest(standing)).toEqual({ ok: standing })
    const direct = { ...live, media: { via: 'direct', handshake: 'hs-1' } }
    expect(judgeFixedModelRequest(direct)).toEqual({ ok: direct })
    for (const [broken, field, reason] of [
      [{ ...live, media: { via: 'direct', audio: 'pcm16' } }, '/media/via', 'value'],
      [{ ...live, media: { via: 'link', handshake: 'hs-1' } }, '/media/via', 'value'],
      [{ ...live, media: { via: 'direct', handshake: '' } }, '/media/handshake', 'value'],
      [{ ...live, media: { via: 'direct', handshake: 5 } }, '/media/handshake', 'value'],
      [
        { ...live, media: { via: 'direct', handshake: 'hs-1', audio: 'pcm16' } },
        '/media',
        'unknown-field',
      ],
      [{ ...live, media: { via: 'link', audio: '' } }, '/media/audio', 'value'],
      [{ ...live, media: 5 }, '/media', 'type'],
      [{ ...live, media: { via: 'link', audio: 'pcm16', more: 1 } }, '/media', 'unknown-field'],
      [{ ...live, voice: '' }, '/voice', 'value'],
      [{ ...live, standby: { idleSeconds: '0' } }, '/standby/idleSeconds', 'integer'],
      [{ ...live, standby: 'soon' }, '/standby', 'type'],
      [{ ...live, history: [{ role: 'nobody' }] }, '/history/0', 'message'],
      [{ ...live, history: 'none' }, '/history', 'type'],
      [{ ...live, instructions: 5 }, '/instructions', 'type'],
      [{ ...live, source: 5 }, '/source', 'type'],
      [{ ...live, suppliers: [] }, '/suppliers', 'value'],
      [{ ...live, input: [] }, '/input', 'value'],
      [{ ...live, input: ['text', 'text'] }, '/input', 'value'],
      [{ ...live, input: ['text', 'smell'] }, '/input/1', 'value'],
      [{ ...live, input: 'text' }, '/input', 'type'],
    ] as const)
      expect(judgeFixedModelRequest(broken), field).toEqual({ failure: { field, reason } })
  })

  it('a live request may ask questions of each side, each named once, with a line from 0 to 1; none is the same as absent', () => {
    const { profile, suppliers, fallback, retryPolicy, source } = request
    const live = {
      kind: 'live',
      profile,
      suppliers,
      fallback,
      retryPolicy,
      source,
      input: ['voice'],
      instructions: 'Talk.',
      history: [],
      voice: null,
      media: { via: 'link', audio: 'pcm16' },
    }
    const end = { name: 'end_call', about: 'caller', instructions: 'True when: bye.', from: 0.9 }
    const bye = { name: 'farewell', about: 'model', instructions: 'True when: bye.', from: 0 }
    const asking = { ...live, asks: [end, { ...bye, from: 1 }] }
    expect(judgeFixedModelRequest(asking)).toEqual({ ok: asking })
    expect(judgeFixedModelRequest({ ...live, asks: [] })).toEqual({ ok: live })
    for (const [asks, field, reason] of [
      ['end_call', '/asks', 'type'],
      [[{ ...end, about: 'both' }], '/asks/0/about', 'value'],
      [[{ ...end, from: 1.01 }], '/asks/0/from', 'range'],
      [[{ ...end, from: -0.1 }], '/asks/0/from', 'range'],
      [[{ ...end, from: '0.9' }], '/asks/0/from', 'type'],
      [[{ ...end, name: '' }], '/asks/0/name', 'value'],
      [[{ ...end, instructions: '' }], '/asks/0/instructions', 'value'],
      [[{ ...end, more: 1 }], '/asks/0', 'unknown-field'],
      [[end, { ...bye, name: 'end_call' }], '/asks/1/name', 'duplicate'],
    ] as const)
      expect(judgeFixedModelRequest({ ...live, asks }), field).toEqual({
        failure: { field, reason },
      })
  })

  it.each(['image', '', null, 1])('refuses %j and names the field', kind => {
    expect(judgeFixedModelRequest({ ...request, kind })).toEqual({
      failure: { field: '/kind', reason: 'value' },
    })
  })

  it.each([null, 5, 'llm', true])('refuses %j, which is no record, at the root', value => {
    expect(judgeFixedModelRequest(value)).toEqual({ failure: { field: '', reason: 'type' } })
  })

  it('a decision request is judged like any request: its suppliers and its source too', () => {
    const { profile, suppliers, fallback, retryPolicy, source } = request
    const ask = { state: 'text', questions: { Q: { type: 'noul' } } }
    const decision = { kind: 'decisions', profile, suppliers, fallback, retryPolicy, source, ask }
    expect(judgeFixedModelRequest({ ...decision, suppliers: [] })).toMatchObject({
      failure: { field: '/suppliers' },
    })
    expect(judgeFixedModelRequest({ ...decision, source: { ...source, digest: 5 } })).toMatchObject(
      { failure: { field: '/source/digest' } },
    )
    expect(judgeFixedModelRequest({ ...decision, ask: { state: 'text' } })).toEqual({
      failure: { field: '/ask', reason: 'value' },
    })
  })

  it('gives a request it has judged back as it is, without reading it again; a copy of it is judged anew', () => {
    const first = judgeFixedModelRequest(request)
    if (!('ok' in first)) throw new Error('the fixture request is refused')
    const read = vi.spyOn(Reflect, 'ownKeys')
    try {
      const again = judgeFixedModelRequest(first.ok)
      expect('ok' in again && again.ok).toBe(first.ok)
      expect(read).not.toHaveBeenCalled()
      const copied = judgeFixedModelRequest(structuredClone(first.ok))
      expect(copied).toEqual(first)
      expect('ok' in copied && copied.ok).not.toBe(first.ok)
      expect(read).toHaveBeenCalled()
    } finally {
      read.mockRestore()
    }
  })

  it('refuses a request that states no model kind', () => {
    const { kind: _kind, ...unstated } = request
    expect(judgeFixedModelRequest(unstated)).toMatchObject({ failure: { field: '/kind' } })
  })
})

describe('the head of a request', () => {
  it('leaves out what a chat or a live request says, keeps which messages it names, and names its representation', () => {
    const named = [{ id: 'm-1' }, { id: 'm-2' }] as never
    const { system: _system, messages: _messages, tools: _tools, ...chatHead } = request
    const witness = messagesWitness(['m-1', 'm-2'] as never)
    expect(witness.count).toBe(2)
    expect(requestHead({ ...request, messages: named })).toEqual({ ...chatHead, witness })
    expect(requestRepresentation(request)).toBe(request.representation)
    const { profile, suppliers, fallback, retryPolicy, source } = request
    const live: LiveModelRequest = {
      kind: 'live',
      profile,
      suppliers,
      fallback,
      retryPolicy,
      source,
      input: ['text', 'voice'],
      instructions: 'Answer the caller briefly.',
      history: named,
      voice: null,
      media: { via: 'link', audio: 'pcm16' },
    }
    const { instructions: _instructions, history: _history, ...liveHead } = live
    expect(requestHead(live)).toEqual({ ...liveHead, witness })
    expect(requestRepresentation(live)).toBe(LIVE_REPRESENTATION)
  })

  it('is as large for a request of a thousand messages as for one of ten', () => {
    const sized = (count: number): number => {
      const messages = Array.from({ length: count }, (_, index) => ({
        id: `msg_${String(index).padStart(22, '0')}`,
      })) as never
      return JSON.stringify(requestHead({ ...request, messages })).length
    }
    expect(sized(1000)).toBe(sized(10) + 2)
  })
})
