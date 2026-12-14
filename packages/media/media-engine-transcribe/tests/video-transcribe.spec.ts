import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { declarationProblem, engineAccepts, type EngineInput } from '@omne-harness/media-contract'
import {
  createVideoTranscribeEngine,
  type SoundExtraction,
  type TranscribeKey,
} from '@omne-harness/media-engine-transcribe'

const servers: ReturnType<typeof createServer>[] = []
afterEach(async () => {
  for (const server of servers.splice(0))
    await new Promise<void>(done => {
      server.closeAllConnections()
      server.close(() => done())
    })
})

/** A transcription service on a free local port that answers the words given, and the bodies it was sent. */
async function service(text: string) {
  const bodies: unknown[] = []
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const parts: Buffer[] = []
    request.on('data', part => parts.push(part as Buffer))
    request.on('end', () => {
      bodies.push(JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown)
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ text }))
    })
  })
  servers.push(server)
  await new Promise<void>(done => server.listen(0, '127.0.0.1', done))
  const { port } = server.address() as AddressInfo
  return { bodies, endpoint: `http://127.0.0.1:${String(port)}/api/v1/audio/transcriptions` }
}
const KEY: TranscribeKey = { kind: 'key', value: 'sk-test-0123' }
const keyed = async () => KEY
const VIDEO = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112])
const SOUND = new Uint8Array([82, 73, 70, 70, 1, 2, 3, 4])

function inputOf(parameters: Readonly<Record<string, unknown>> = {}): EngineInput {
  return {
    access: { tenant: 'tenant-1' as never, principal: null },
    media: {
      mediaType: 'video/mp4',
      bytes: VIDEO.byteLength,
      async *open() {
        yield VIDEO
      },
    },
    parameters,
    signal: new AbortController().signal,
  }
}
const extracting = (answer: SoundExtraction) => vi.fn(async () => answer)

describe('the engine video.transcribe', () => {
  it('declares a remote engine of the three video types the custody keeps, up to the size of a video', () => {
    const { declaration } = createVideoTranscribeEngine({
      endpoint: 'https://openrouter.ai/api/v1/audio/transcriptions',
      key: keyed,
      extract: extracting({ kind: 'sound', wav: SOUND }),
    })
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

  it('takes the whole sound out and sends it as a recording, with the model and the language', async () => {
    const { bodies, endpoint } = await service('  game, set and match ')
    const extract = extracting({ kind: 'sound', wav: SOUND })
    const engine = createVideoTranscribeEngine({ endpoint, key: keyed, extract })
    const input = inputOf({ model: 'openai/whisper-large-v3-turbo', language: 'en' })
    expect(await engine.convert(input)).toEqual({
      kind: 'converted',
      text: 'game, set and match',
      derived: [],
    })
    expect(extract).toHaveBeenCalledWith(input.media, input.signal)
    expect(bodies).toEqual([
      {
        model: 'openai/whisper-large-v3-turbo',
        input_audio: { data: Buffer.from(SOUND).toString('base64'), format: 'wav' },
        language: 'en',
      },
    ])
  })

  it('answers what the extraction answers when there is no sound to send, and sends nothing', async () => {
    const { bodies, endpoint } = await service('x')
    const answers: readonly SoundExtraction[] = [
      { kind: 'inconvertible', reason: 'no-text' },
      { kind: 'inconvertible', reason: 'damaged' },
      { kind: 'inconvertible' },
      { kind: 'failed', reason: 'error' },
      { kind: 'failed', reason: 'unavailable' },
    ]
    for (const answer of answers) {
      const engine = createVideoTranscribeEngine({
        endpoint,
        key: keyed,
        extract: extracting(answer),
      })
      expect(await engine.convert(inputOf())).toEqual(answer)
    }
    expect(bodies).toEqual([])
  })

  it('cannot convert a sound longer than the transcription takes, and says nothing went', async () => {
    const { bodies, endpoint } = await service('x')
    const wav = new Uint8Array(25 * 1024 * 1024 + 1)
    const engine = createVideoTranscribeEngine({
      endpoint,
      key: keyed,
      extract: extracting({ kind: 'sound', wav }),
    })
    expect(await engine.convert(inputOf())).toEqual({ kind: 'inconvertible' })
    expect(bodies).toEqual([])
  })

  it('sends a sound exactly as long as the transcription takes', async () => {
    const { bodies, endpoint } = await service('all of it')
    const wav = new Uint8Array(25 * 1024 * 1024)
    const engine = createVideoTranscribeEngine({
      endpoint,
      key: keyed,
      extract: extracting({ kind: 'sound', wav }),
    })
    expect(await engine.convert(inputOf())).toMatchObject({ kind: 'converted', text: 'all of it' })
    expect(bodies).toHaveLength(1)
  })

  it.each([
    [400, 'error'],
    [503, 'unavailable'],
  ] as const)(
    'answers a refusal %i that carries no body as the refusal it is',
    async (status, reason) => {
      const engine = createVideoTranscribeEngine({
        endpoint: 'https://transcribe.test/x',
        key: keyed,
        extract: extracting({ kind: 'sound', wav: SOUND }),
        fetch: async () => new Response(null, { status }),
      })
      expect(await engine.convert(inputOf())).toEqual({ kind: 'failed', reason })
    },
  )

  it('does not take the sound out when no key is found', async () => {
    const extract = extracting({ kind: 'sound', wav: SOUND })
    const engine = createVideoTranscribeEngine({
      endpoint: 'https://transcribe.test/x',
      key: async () => ({ kind: 'missing' }),
      extract,
    })
    expect(await engine.convert(inputOf())).toEqual({ kind: 'failed', reason: 'unavailable' })
    expect(extract).not.toHaveBeenCalled()
  })
})
