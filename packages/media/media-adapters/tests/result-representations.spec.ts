import { describe, expect, it, vi } from 'vitest'
import type { ContentBlock, ContentReference } from '@omne-harness/content-block'
import type { EngineOutput, Media, Preprocess } from '@omne-harness/media-contract'
import { createResultRepresentations } from '@omne-harness/media-adapters'
import { ENGINE, ok, png, T1, VOICE, wav, world } from './world.ts'

const seen = { toHuman: true, toModel: true }
const hidden = { toHuman: true, toModel: false }
const TEXT_ONLY = { input: ['text'] as const, fileTypes: [] }
const HEARS = { input: ['text', 'voice'] as const, fileTypes: [] }
const SEES = { input: ['text', 'image'] as const, fileTypes: [] }
const READS_PDF = { input: ['text'] as const, fileTypes: ['application/pdf'] }

const referring = (
  kind: 'voice' | 'image' | 'file',
  ref: ContentReference,
  more: object = {},
): ContentBlock =>
  ({
    kind,
    id: `b-${kind}`,
    visibility: seen,
    ref,
    transcript: null,
    ...(kind === 'file' ? { name: 'clip' } : {}),
    ...more,
  }) as ContentBlock
const words = (text: string): EngineOutput => ({ kind: 'converted', text, derived: [] })
const SNAPSHOT = { outcome: 'converted', definition: VOICE, engine: ENGINE, text: null, others: [] }

async function recording(answer: () => Promise<EngineOutput>) {
  const engine = vi.fn(answer)
  const w = world(undefined, engine)
  const ref = await w.staged(T1, 'up-v', wav(), 'audio/wav')
  const port = createResultRepresentations<string>(() => w.media)
  const prepare = (blocks: readonly ContentBlock[], capability = TEXT_ONLY) =>
    port.prepare({
      principal: 'someone',
      tenant: T1,
      blocks,
      capability,
      signal: new AbortController().signal,
    })
  return { w, ref, engine, prepare }
}

/** Representations whose `ensure` answers as given and counts how often it was asked. */
function answering(answer: Awaited<ReturnType<Media['representations']['ensure']>>) {
  const ensure = vi.fn(async () => answer)
  const media = { representations: { ensure } } as unknown as Pick<Media, 'representations'>
  const port = createResultRepresentations<string>(() => media)
  const prepare = (blocks: readonly ContentBlock[]) =>
    port.prepare({
      principal: 'someone',
      tenant: T1,
      blocks,
      capability: TEXT_ONLY,
      signal: new AbortController().signal,
    })
  return { ensure, prepare }
}
const REF: ContentReference = {
  storage: 'media',
  key: 'k',
  mediaType: 'audio/wav',
  bytes: '64',
  digest: `sha256:${'a'.repeat(64)}`,
}

// formal.md T2: each row of the table, top to bottom, takes the first that holds.
describe('the representations of a result before it is adopted (T2)', () => {
  it('leaves words, and a block the model does not see, as they are and asks for nothing', async () => {
    const { ensure, prepare } = answering({ ok: { kind: 'not-needed' } })
    const blocks = [
      { kind: 'text', id: 't', visibility: seen, text: 'here it is' },
      referring('voice', REF, { visibility: hidden }),
    ] as ContentBlock[]
    expect(ok(await prepare(blocks))).toEqual(blocks)
    expect(ensure).not.toHaveBeenCalled()
  })

  it('leaves a block that has its snapshot already', async () => {
    const { ensure, prepare } = answering({ ok: { kind: 'not-needed' } })
    const blocks = [referring('voice', REF, { snapshot: SNAPSHOT })]
    expect(ok(await prepare(blocks))).toEqual(blocks)
    expect(ensure).not.toHaveBeenCalled()
  })

  it('leaves a block the model takes as it is: its modality, a video by its frames, a file type it lists', async () => {
    const video = { ...REF, mediaType: 'video/mp4' }
    const pdf = { ...REF, mediaType: 'application/pdf' }
    const { ensure } = answering({ ok: { kind: 'not-needed' } })
    const w = world()
    const port = createResultRepresentations<string>(() => ({
      representations: { ...w.media.representations, ensure },
    }))
    const cases = [
      [referring('voice', REF), HEARS],
      [referring('image', { ...REF, mediaType: 'image/png' }), SEES],
      [referring('file', video), SEES],
      [referring('file', pdf), READS_PDF],
    ] as const
    for (const [block, capability] of cases) {
      const answer = await port.prepare({
        principal: 'someone',
        tenant: T1,
        blocks: [block],
        capability,
        signal: new AbortController().signal,
      })
      expect(ok(answer)).toEqual([block])
    }
    expect(ensure).not.toHaveBeenCalled()
  })

  it('writes the snapshot and the few words in line of a medium it converted', async () => {
    const { ref, engine, prepare } = await recording(async () => words('hello there'))
    const block = referring('voice', ref)
    expect(ok(await prepare([block]))).toEqual([
      { ...block, transcript: 'hello there', snapshot: SNAPSHOT },
    ])
    expect(engine).toHaveBeenCalledTimes(1)
  })

  it('converts the medium among words and blocks it leaves, and leaves those as they are', async () => {
    const { ref, prepare } = await recording(async () => words('hello there'))
    const said = { kind: 'text', id: 't', visibility: seen, text: 'the recording' } as ContentBlock
    const block = referring('voice', ref)
    expect(ok(await prepare([said, block]))).toEqual([
      said,
      { ...block, transcript: 'hello there', snapshot: SNAPSHOT },
    ])
  })

  it('keeps many words behind a reference in the snapshot', async () => {
    const { ref, prepare } = await recording(async () => words('more words than the line holds'))
    const [block] = ok(await prepare([referring('voice', ref)])) as unknown as [
      Record<string, unknown>,
    ]
    expect(block['transcript']).toBeNull()
    expect(block['snapshot']).toMatchObject({
      outcome: 'converted',
      text: expect.objectContaining({ mediaType: 'text/plain' }) as unknown,
    })
  })

  it('writes that a medium could not be converted, with the reason when there is one', async () => {
    const { ref, prepare } = await recording(async () => ({
      kind: 'inconvertible',
      reason: 'no-text',
    }))
    const [block] = ok(await prepare([referring('voice', ref)])) as unknown as [
      Record<string, unknown>,
    ]
    expect(block['snapshot']).toStrictEqual({
      outcome: 'inconvertible',
      definition: VOICE,
      engine: ENGINE,
      reason: 'no-text',
    })
    expect(block['transcript']).toBeNull()
  })

  it.each<[string, Awaited<ReturnType<Media['representations']['ensure']>>]>([
    ['no definition in force', { ok: { kind: 'not-needed' } }],
    ['a failed conversion', { ok: { kind: 'failed', reason: 'engine-error' } }],
    ['an engine that is not there', { ok: { kind: 'failed', reason: 'engine-unavailable' } }],
    ['a cancelled conversion', { ok: { kind: 'failed', reason: 'cancelled' } }],
    ['a reference the custody does not know', { failure: { kind: 'invalid-reference' } }],
  ])('writes nothing on a block for %s: a failure is no fact', async (_, answer) => {
    const { ensure, prepare } = answering(answer)
    const blocks = [referring('voice', REF)]
    expect(ok(await prepare(blocks))).toEqual(blocks)
    expect(ensure).toHaveBeenCalledTimes(1)
  })

  it('converts the same medium once however often the result names it', async () => {
    const { ref, engine, prepare } = await recording(async () => words('hi'))
    const blocks = [referring('voice', ref), { ...referring('voice', ref), id: 'b-again' }]
    const answer = ok(await prepare(blocks as ContentBlock[]))
    expect(answer.map(block => ('snapshot' in block ? block.snapshot : null))).toEqual([
      SNAPSHOT,
      SNAPSHOT,
    ])
    expect(engine).toHaveBeenCalledTimes(1)
  })

  it('asks the media with the tenant and principal of the call and the signal it was given', async () => {
    const { ensure, prepare } = answering({ ok: { kind: 'not-needed' } })
    await prepare([referring('voice', REF)])
    expect(ensure).toHaveBeenCalledWith({
      access: { tenant: T1, principal: 'someone' },
      ref: REF,
      signal: expect.any(AbortSignal) as unknown,
    })
  })

  it('answers unavailable when the custody of media is not there and a block needs it', async () => {
    const port = createResultRepresentations<string>(() => undefined)
    const answer = await port.prepare({
      principal: 'someone',
      tenant: T1,
      blocks: [referring('voice', REF)],
      capability: TEXT_ONLY,
      signal: new AbortController().signal,
    })
    expect(answer).toEqual({
      failure: {
        kind: 'unavailable',
        owner: 'media',
        diagnostic: expect.stringMatching(/\S/) as unknown,
      },
    })
    const none = await port.prepare({
      principal: 'someone',
      tenant: T1,
      blocks: [referring('image', { ...REF, mediaType: 'image/png' })],
      capability: SEES,
      signal: new AbortController().signal,
    })
    expect(none).toHaveProperty('ok')
  })

  it('takes a picture that only a model that sees takes as it is to its conversion otherwise', async () => {
    const w = world()
    const ref = await w.staged(T1, 'up-p', png(4, 3), 'image/png')
    const ensure = vi.fn(async (): Promise<{ ok: Preprocess }> => ({ ok: { kind: 'not-needed' } }))
    const port = createResultRepresentations<string>(() => ({
      representations: { ...w.media.representations, ensure },
    }))
    const block = referring('image', ref)
    const answer = await port.prepare({
      principal: 'someone',
      tenant: T1,
      blocks: [block],
      capability: TEXT_ONLY,
      signal: new AbortController().signal,
    })
    expect(ok(answer)).toEqual([block])
    expect(ensure).toHaveBeenCalledTimes(1)
  })
})
