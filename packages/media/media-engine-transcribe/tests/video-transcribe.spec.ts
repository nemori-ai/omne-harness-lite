import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { declarationProblem, engineAccepts } from '@omne-harness/media-contract'
import {
  createVideoTranscribeEngine,
  type SoundExtraction,
} from '@omne-harness/media-engine-transcribe'
import { inputOf, referenceOf, world } from './world.ts'

const SOUND = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4])
const extracting = (answer: SoundExtraction) => vi.fn(async () => answer)
const video = (given: Parameters<typeof inputOf>[0] = {}) =>
  inputOf({ mediaType: 'video/mp4', ...given })

describe('the engine video.transcribe', () => {
  it('declares a remote engine of the three video types the custody keeps, up to the size of a video', () => {
    const extract = extracting({ kind: 'sound', wav: SOUND })
    const { declaration } = createVideoTranscribeEngine(world().ports, extract)
    expect(declarationProblem(declaration)).toBeNull()
    expect(declaration).toMatchObject({
      name: 'video.transcribe',
      egress: { kind: 'remote', destination: 'openrouter.ai' },
      maxBytes: 256 * 1024 * 1024,
      parameters: {
        type: 'object',
        properties: { model: { type: 'string' }, language: { type: 'string' } },
        additionalProperties: false,
      },
    })
    for (const type of ['video/mp4', 'video/quicktime', 'video/webm'])
      expect(engineAccepts(declaration, type), type).toBe(true)
    expect(engineAccepts(declaration, 'audio/wav')).toBe(false)
  })

  it('takes the whole sound out, stages it in parts and asks for it as a recording', async () => {
    const w = world()
    const extract = extracting({ kind: 'sound', wav: SOUND })
    const input = video({ parameters: { language: 'en' } })
    const engine = createVideoTranscribeEngine(w.ports, extract)
    expect(await engine.convert(input)).toMatchObject({ kind: 'converted' })
    expect(extract).toHaveBeenCalledWith(input.media, input.signal)
    const digest = `sha256:${createHash('sha256').update(SOUND).digest('hex')}`
    expect(w.uploaded).toEqual([
      {
        mediaType: 'audio/wav',
        parts: [SOUND.subarray(0, 3), SOUND.subarray(3, 6), SOUND.subarray(6)],
        digest,
      },
    ])
    expect(w.prepared[0]?.parameters).toEqual({
      sourceAudio: [referenceOf('staged-1', 'audio/wav', 8)],
      language: 'en',
    })
  })

  it('answers what the extraction answers when there is no sound to send, and asks nothing', async () => {
    const w = world()
    const answers: readonly SoundExtraction[] = [
      { kind: 'inconvertible', reason: 'no-text' },
      { kind: 'inconvertible' },
      { kind: 'failed', reason: 'error' },
      { kind: 'failed', reason: 'unavailable' },
    ]
    for (const answer of answers)
      expect(
        await createVideoTranscribeEngine(w.ports, extracting(answer)).convert(video()),
      ).toEqual(answer)
    expect(w.log).toEqual([])
    expect(w.uploaded).toEqual([])
  })

  it('takes a sound as long as one transcription takes and no longer', async () => {
    const w = world()
    const upTo = (bytes: number) =>
      createVideoTranscribeEngine(
        { ...w.ports, uploads: () => undefined },
        extracting({ kind: 'sound', wav: new Uint8Array(bytes) }),
      ).convert(video())
    expect(await upTo(25_000_001)).toEqual({ kind: 'inconvertible' })
    expect(await upTo(25_000_000)).toEqual({ kind: 'failed', reason: 'unavailable' })
  })

  it.each(['begin', 'append', 'commit'] as const)(
    'asks nothing when the custody refuses the sound at %s',
    async step => {
      const w = world()
      w.state.refuseUpload = step
      const engine = createVideoTranscribeEngine(w.ports, extracting({ kind: 'sound', wav: SOUND }))
      expect(await engine.convert(video())).toEqual({ kind: 'failed', reason: 'unavailable' })
      expect(w.log).toEqual([])
    },
  )
})
