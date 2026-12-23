import type { ContentReference } from '@omne-harness/content-block'
import { writeJsonText } from '@omne-harness/json-text'
import type { GenerationParameter, Supplier } from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import type { GenerationEndpoint } from '../src/config.ts'
import { recordAdoption, recordProvider } from '../src/family-table.ts'
import type { GenerationRecord } from '../src/family-kit/generation.ts'
import { bindGeneration, generationCodec } from '../src/images/binding.ts'
import { LIMITS } from './support/test-family.ts'

const MAX_PRODUCT = 3000
const WORDS = { kind: 'text', maxLength: '2000' } as const
const SOUND = {
  kind: 'media',
  modality: 'voice',
  max: '1',
  maxBytes: '1048576',
  mediaTypes: ['audio/mpeg'],
} as const

const record = (generation: Partial<GenerationRecord['generation']>): GenerationRecord => ({
  name: 'vendor/model',
  revision: '1',
  route: { provider: 'gateway', model: 'vendor/model' },
  status: 'current',
  generation: {
    output: 'voice',
    maxProducts: '4',
    parameters: [{ name: 'prompt', required: true, value: WORDS }],
    wire: { prompt: { field: 'prompt' } },
    ...generation,
  },
  profile: { evidence: 'none' },
})

const SONG: ContentReference = {
  storage: 'media',
  key: 'song',
  mediaType: 'audio/mpeg',
  bytes: '3',
  digest: `sha256:${'a'.repeat(64)}`,
}
const READ = {
  reference: SONG,
  mime: 'audio/mpeg',
  bytes: new Uint8Array([1, 2, 3]),
  measurement: { reference: SONG, bytes: '3', mediaType: 'audio/mpeg', kind: 'file' as const },
}

function codecOf(
  of: GenerationRecord,
  endpoint: GenerationEndpoint,
  parameters: readonly GenerationParameter[],
) {
  const supplier: Supplier = {
    adoption: recordAdoption('test', of),
    provider: recordProvider(of),
    model: of.route.model,
    credential: { layer: 'official' },
  }
  const limits = { maxProductBytes: MAX_PRODUCT, json: LIMITS.json }
  return generationCodec(bindGeneration('test', of, supplier, endpoint), parameters, limits, 1000)
}

function bodyOf(...given: Parameters<typeof codecOf>): unknown {
  const encoded = codecOf(...given).encode([READ], [])
  if (!('ok' in encoded)) throw new Error(JSON.stringify(encoded))
  return JSON.parse(writeJsonText(encoded.ok.body))
}

describe('how a record writes a parameter', () => {
  it('nests a field in the objects the record names, beside what is there already', () => {
    const within = ['provider', 'options'] as const
    const nested = record({
      parameters: [
        { name: 'negativePrompt', required: false, value: WORDS },
        { name: 'prompt', required: true, value: WORDS },
        { name: 'quality', required: false, value: { kind: 'choice', values: ['low'] } },
      ],
      wire: {
        prompt: { field: 'prompt' },
        negativePrompt: { field: 'negativePrompt', within },
        quality: { field: 'mode', within },
      },
    })
    expect(
      bodyOf(nested, 'videos', [
        { name: 'negativePrompt', value: 'rain' },
        { name: 'prompt', value: 'a street' },
        { name: 'quality', value: 'low' },
      ]),
    ).toEqual({
      model: 'vendor/model',
      prompt: 'a street',
      provider: { options: { negativePrompt: 'rain', mode: 'low' } },
    })
  })

  it('writes the fields a given parameter sets over the fixed ones, and leaves them when it is not given', () => {
    const sung = record({
      parameters: [
        { name: 'lyrics', required: false, value: WORDS },
        { name: 'prompt', required: true, value: WORDS },
      ],
      wire: {
        prompt: { field: 'prompt' },
        lyrics: { field: 'lyrics', sets: { is_instrumental: false } },
      },
      fixed: { is_instrumental: true },
    })
    const words = { name: 'prompt', value: 'folk' } as const
    expect(bodyOf(sung, 'queue', [words])).toEqual({ prompt: 'folk', is_instrumental: true })
    expect(bodyOf(sung, 'queue', [{ name: 'lyrics', value: 'la la' }, words])).toEqual({
      prompt: 'folk',
      lyrics: 'la la',
      is_instrumental: false,
    })
  })

  it('writes pairs of words as a list of objects, a decimal as a number, and a field for each of two providers', () => {
    const dubbed = record({
      parameters: [
        { name: 'x-glossary', required: false, value: { kind: 'pairs', maxLength: '256' } },
        { name: 'x-speed', required: false, value: { kind: 'decimal', min: '0.5', max: '2' } },
        { name: 'x-format', required: false, value: { kind: 'choice', values: ['mov'] } },
      ],
      wire: {
        'x-glossary': { field: 'glossaries', pairs: ['source', 'target'] },
        'x-speed': { field: 'speed' },
        'x-format': { field: 'format', within: ['options', 'a'], alsoWithin: ['options', 'b'] },
      },
    })
    expect(
      bodyOf(dubbed, 'queue', [
        { name: 'x-format', value: 'mov' },
        { name: 'x-glossary', value: 'Kling = 可灵\n\nx = a = b\n' },
        { name: 'x-speed', value: '1.25' },
      ]),
    ).toEqual({
      glossaries: [
        { source: 'Kling', target: '可灵' },
        { source: 'x', target: 'a = b' },
      ],
      speed: 1.25,
      options: { a: { format: 'mov' }, b: { format: 'mov' } },
    })
  })

  it('has a file to put first for a text the upstream takes as one, though no medium goes there', () => {
    const titled = record({
      parameters: [{ name: 'x-subtitles', required: false, value: WORDS }],
      wire: { 'x-subtitles': { field: 'subtitle_url', file: { mediaType: 'text/srt' } } },
    })
    const { uploads } = codecOf(titled, 'queue', [{ name: 'x-subtitles', value: '你好' }])
    expect(uploads?.media).toEqual([])
    expect(uploads?.made.map(({ mime, bytes }) => [mime, Buffer.from(bytes).toString()])).toEqual([
      ['text/srt', '你好'],
    ])
  })

  it('does not write what a switch sets when the switch is off', () => {
    const song = record({
      parameters: [{ name: 'x-writeLyrics', required: false, value: { kind: 'switch' } }],
      wire: { 'x-writeLyrics': { field: 'optimizer', sets: { instrumental: false } } },
      fixed: { instrumental: true },
    })
    const bodies = [true, false].map(value =>
      bodyOf(song, 'queue', [{ name: 'x-writeLyrics', value }]),
    )
    expect(bodies).toEqual([
      { optimizer: true, instrumental: false },
      { optimizer: false, instrumental: true },
    ])
  })

  it('puts a sound of a completions-media request after its words, as raw base64 with its format', () => {
    const song = record({
      parameters: [
        { name: 'prompt', required: true, value: WORDS },
        { name: 'audios', required: false, value: SOUND },
      ],
      wire: {
        prompt: { field: 'content' },
        audios: {
          field: 'content',
          media: { entry: 'sound', formats: { 'audio/mpeg': 'mp3' } },
        },
      },
    })
    expect(
      bodyOf(song, 'completions-media', [
        { name: 'audios', value: [SONG] },
        { name: 'prompt', value: 'build on this' },
      ]),
    ).toMatchObject({
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'build on this' },
            { type: 'input_audio', input_audio: { data: 'AQID', format: 'mp3' } },
          ],
        },
      ],
    })
  })

  it('asks for several images whole, and lets the answer hold as many as were asked for', () => {
    const drawn = record({
      output: 'image',
      parameters: [
        { name: 'count', required: false, value: { kind: 'integer', min: '1', max: '4' } },
        { name: 'prompt', required: true, value: WORDS },
      ],
      wire: { prompt: { field: 'prompt' }, count: { field: 'n', framing: 'whole' } },
    })
    const words = { name: 'prompt', value: 'a cat' } as const
    const one = codecOf(drawn, 'images', [words])
    const four = codecOf(drawn, 'images', [{ name: 'count', value: '4' }, words])
    expect(one.framing).toBeUndefined()
    expect(four.framing).toBe('whole')
    expect(bodyOf(drawn, 'images', [{ name: 'count', value: '4' }, words])).toEqual({
      model: 'vendor/model',
      prompt: 'a cat',
      n: 4,
    })
    expect(one.frameLimits?.maxEventBytes).toBe(4000 + 65_536)
    expect(four.frameLimits?.maxEventBytes).toBe(4 * 4000 + 65_536)
    expect(four.frameLimits?.json.maxStringLength).toBe(4000)
  })
})
