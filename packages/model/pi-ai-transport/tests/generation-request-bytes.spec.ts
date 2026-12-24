import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { bindGeneration, generationCodec } from '../src/images/binding.ts'
import { recordAdoption, recordProvider } from '../src/family-table.ts'

// A generation body is judged by size once, in request bytes; its own read-back is no second gate.
// The read-back counts UTF-8 bytes, so its widened budget must too: a body over the JSON budget with
// one character past ASCII in its prompt was refused before it left (the transport-invalid of #5b).
const MODEL = 'openai/gpt-image-2.6-flare'
const RECORD = {
  name: MODEL,
  revision: '2',
  route: { provider: 'openrouter', model: MODEL },
  status: 'current',
  generation: {
    output: 'image',
    maxProducts: '1',
    parameters: [
      { name: 'prompt', required: true, value: { kind: 'text', maxLength: '32000' } },
      {
        name: 'images',
        required: false,
        value: {
          kind: 'media',
          modality: 'image',
          max: '16',
          maxBytes: '10485760',
          mediaTypes: ['image/png'],
        },
      },
    ],
    wire: {
      prompt: { field: 'prompt' },
      images: {
        field: 'input_references',
        media: { entry: 'image_url' },
        framing: 'whole',
      },
    },
  },
  profile: { evidence: 'test' },
} as const
const SUPPLIER = {
  adoption: recordAdoption('test', RECORD),
  provider: recordProvider(RECORD),
  model: MODEL,
  credential: { layer: 'official' },
} as const
// The JSON budget of the local deployment: a body with one reference near a megabyte passes it.
const JSON_LIMITS = {
  maxBytes: 1_048_576,
  maxDepth: 64,
  maxItems: 4096,
  maxMembers: 1024,
  maxStringLength: 1_048_576,
  maxNumberLength: 64,
}

function encoded(prompt: string, size: number) {
  const image = {
    storage: 'local',
    key: 'k',
    mediaType: 'image/png',
    bytes: String(size),
    digest: `sha256:${'a'.repeat(64)}`,
  }
  const codec = generationCodec(
    bindGeneration('test', RECORD, SUPPLIER, 'images'),
    [
      { name: 'prompt', value: prompt },
      { name: 'images', value: [image] },
    ],
    { maxProductBytes: 20_971_520, json: JSON_LIMITS },
    900_000,
  )
  return codec.encode(
    [
      {
        reference: image,
        mime: 'image/png',
        bytes: new Uint8Array(size),
        measurement: {
          reference: image,
          bytes: String(size),
          mediaType: 'image/png',
          kind: 'image',
          widthPixels: '1',
          heightPixels: '1',
        },
      },
    ],
    [],
  )
}

describe('a generation body over the JSON budget', () => {
  for (const prompt of [
    'a red bicycle - wide shot',
    'a red bicycle — wide shot',
    '红色自行车，全景',
  ])
    it(`is encoded with the prompt ${JSON.stringify(prompt)}`, () => {
      expect(encoded(prompt, 1_000_000)).not.toHaveProperty('failure')
    })
})

it('encodes every declared generation, whatever the prompt script and the size of its reference', () => {
  fc.assert(
    fc.property(
      fc.string({ unit: 'grapheme', maxLength: 200 }),
      fc.integer({ min: 0, max: 1_200_000 }),
      (prompt, size) => {
        expect(encoded(prompt, size)).not.toHaveProperty('failure')
      },
    ),
    { numRuns: 60, seed: 7 },
  )
})
