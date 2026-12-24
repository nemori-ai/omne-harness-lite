import { describe, expect, it } from 'vitest'
import { declarationProblem, engineAccepts } from '@omne-harness/media-contract'
import { engineConformanceCases } from '@omne-harness/media-contract/testing'
import {
  createTranscribeEngine,
  TRANSCRIPTION_CONSUMER,
  TRANSCRIPTION_SOURCE,
  transcriptionCompletion,
  verifyTranscriptionHandoff,
} from '@omne-harness/media-engine-transcribe'
import type { ModelCallId, ModelFaultCause, ResultVersion } from '@omne-harness/model-contract'
import { inputOf, PRINCIPAL, referenceOf, TENANT, words, world } from './world.ts'

const flush = () => new Promise(resolve => setTimeout(resolve, 0))

describe('the engine voice.transcribe', () => {
  it('declares a sound remote engine of speech that names where the bytes go', () => {
    const { declaration } = createTranscribeEngine(world().ports)
    expect(declarationProblem(declaration)).toBeNull()
    expect(declaration).toMatchObject({
      name: 'voice.transcribe',
      egress: { kind: 'remote', destination: 'openrouter.ai' },
      maxBytes: 25_000_000,
    })
    for (const type of ['wav', 'x-wav', 'mpeg', 'flac', 'ogg', 'webm', 'mp4', 'aac'])
      expect(engineAccepts(declaration, `audio/${type}`), type).toBe(true)
    expect(engineAccepts(declaration, 'application/pdf')).toBe(false)
  })

  it('asks one generation of Model for the recording by its reference, as the work of the session, and answers the words', async () => {
    const w = world()
    const parameters = { model: 'openai/whisper-large-v3-turbo', language: 'zh' }
    expect(await createTranscribeEngine(w.ports).convert(inputOf({ parameters }))).toEqual({
      kind: 'converted',
      text: '今天下午三点开会。',
      derived: [],
    })
    expect(w.prepared).toEqual([
      {
        tenant: TENANT,
        principal: PRINCIPAL,
        model: 'openai/whisper-large-v3-turbo',
        parameters: { sourceAudio: [referenceOf('medium-1', 'audio/wav', 8)], language: 'zh' },
        source: TRANSCRIPTION_SOURCE,
      },
    ])
    expect(w.only().consumer).toMatchObject({
      owner: TRANSCRIPTION_CONSUMER,
      work: 'session-1',
      purpose: 'transcribe',
    })
    expect(w.log).toEqual(['prepare', 'admit', 'inspect', 'beginRead', 'closeRead', 'acknowledge'])
  })

  it('asks the default model and no language when the definition gives none, and names no session where none asks', async () => {
    const w = world()
    w.state.work = { principal: 'the engine itself', session: null }
    await createTranscribeEngine(w.ports).convert(inputOf())
    expect(w.prepared[0]).toMatchObject({
      model: 'qwen/qwen3-asr-0.6b',
      principal: 'the engine itself',
    })
    expect(w.prepared[0]?.parameters).toEqual({
      sourceAudio: [referenceOf('medium-1', 'audio/wav', 8)],
    })
    expect(w.only().consumer).toMatchObject({ work: 'no-session' })
  })

  it('joins the words of every page, and a recording without words cannot be converted', async () => {
    const w = world()
    w.state.next.looks = 3
    w.state.next.pages = [words('one '), words('two')]
    const engine = createTranscribeEngine(w.ports)
    expect(await engine.convert(inputOf())).toMatchObject({ kind: 'converted', text: 'one two' })
    w.state.next.pages = [words('  ')]
    expect(await engine.convert(inputOf())).toEqual({ kind: 'inconvertible' })
    w.state.next.pages = [[]]
    expect(await engine.convert(inputOf())).toEqual({ kind: 'inconvertible' })
  })

  it.each<[ModelFaultCause, string]>([
    ['input-rejected', 'error'],
    ['input-over-limit', 'error'],
    ['credential', 'unavailable'],
    ['upstream-unavailable', 'unavailable'],
    ['stream-lost', 'outcome-unknown'],
    ['upstream-protocol', 'outcome-unknown'],
  ])(
    'answers a call that failed for %s as %s, its result taken all the same',
    async (cause, reason) => {
      const w = world()
      w.state.next.termination = { kind: 'failed', fault: { cause } } as never
      expect(await createTranscribeEngine(w.ports).convert(inputOf())).toEqual({
        kind: 'failed',
        reason,
      })
      expect(w.only().acknowledged).toHaveLength(1)
      expect(w.log).not.toContain('beginRead')
    },
  )

  it('answers a model that cannot be used as unavailable and a request that does not hold as an error', async () => {
    const w = world()
    const engine = createTranscribeEngine(w.ports)
    const answered = async () => ((await engine.convert(inputOf())) as { reason: string }).reason
    w.state.refuse.set('prepare', { kind: 'invalid', field: 'model', reason: 'no such model' })
    expect(await answered()).toBe('unavailable')
    w.state.refuse.set('prepare', { kind: 'invalid', field: 'language', reason: 'too long' })
    expect(await answered()).toBe('error')
    w.state.refuse.delete('prepare')
    w.state.refuse.set('admit', { kind: 'denied', action: 'admit' })
    expect(await answered()).toBe('unavailable')
    w.state.modelAway = true
    expect(await answered()).toBe('unavailable')
    w.state.modelAway = false
    w.state.work = undefined
    expect(await answered()).toBe('unavailable')
    w.state.work = { principal: PRINCIPAL, session: 'session-1' }
    w.state.preparationAway = true
    expect(await answered()).toBe('unavailable')
    expect(w.calls.size).toBe(0)
  })

  it('does not know the outcome of a call whose words cannot be read', async () => {
    const away = { kind: 'unavailable', dependency: 'test', diagnostic: 'away' } as const
    for (const step of ['beginRead', 'readNext'] as const) {
      const w = world()
      w.state.next.pages = [words('one '), words('two')]
      w.state.refuse.set(step, away)
      expect(await createTranscribeEngine(w.ports).convert(inputOf())).toEqual({
        kind: 'failed',
        reason: 'outcome-unknown',
      })
    }
  })

  it('stops a call its asker gave up and takes its result, so its place is given back', async () => {
    const w = world()
    const asker = new AbortController()
    w.state.next.looks = null
    w.state.onWait = () => asker.abort()
    await createTranscribeEngine(w.ports).convert(inputOf({ signal: asker.signal }))
    await flush()
    expect(w.log).toContain('cancel')
    expect(w.only().acknowledged).toHaveLength(1)
  })

  it('stops a call that may have been taken without word of it', async () => {
    const w = world()
    w.state.refuse.set('admit', { kind: 'commit-unknown', operation: 'x' as never })
    expect(await createTranscribeEngine(w.ports).convert(inputOf())).toEqual({
      kind: 'failed',
      reason: 'outcome-unknown',
    })
    await flush()
    expect(w.log).toContain('cancel')
    expect(w.only().acknowledged).toHaveLength(1)
  })

  it('makes no call for an asker that has already gone', async () => {
    const w = world()
    await createTranscribeEngine(w.ports).convert(inputOf({ signal: AbortSignal.abort() }))
    expect(w.log).toEqual([])
  })

  it('proves the handoff of its own call only', () => {
    const call = 'mcall_transcribe_1' as ModelCallId
    const result = 'v1' as ResultVersion
    const completion = transcriptionCompletion(call, result)
    const given = {
      call,
      result,
      consumer: { owner: TRANSCRIPTION_CONSUMER, work: 's', position: 'p', purpose: 'transcribe' },
      evidence: { kind: 'processed', completion },
    }
    expect(verifyTranscriptionHandoff(given)).toEqual(completion)
    expect(verifyTranscriptionHandoff({ ...given, result: 'v2' as ResultVersion })).toBeNull()
    expect(
      verifyTranscriptionHandoff({ ...given, consumer: { ...given.consumer, owner: 'other' } }),
    ).toBeNull()
  })
})

describe('the engine voice.transcribe as any engine', () => {
  for (const { name, run } of engineConformanceCases)
    it(name, () =>
      run(async () => ({
        engine: createTranscribeEngine(world().ports),
        samples: [
          {
            mediaType: 'audio/wav',
            bytes: new Uint8Array(8),
            parameters: {},
            expect: 'converted' as const,
          },
        ],
      })),
    )
})
