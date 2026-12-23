import { describe, expect, it } from 'vitest'
import {
  generationRuleText,
  generationTaken,
  judgeGeneration,
  type GenerationProfileTerms,
} from '../src/index.ts'

const SOUND = {
  kind: 'media',
  modality: 'voice',
  max: '3',
  maxBytes: '15728640',
  mediaTypes: ['audio/mpeg', 'audio/wav'],
} as const

describe('what a declaration says in words', () => {
  it.each([
    [{ kind: 'text', maxLength: '2000' }, 'text, up to 2000 characters'],
    [{ kind: 'integer', min: '4', max: '30' }, 'a whole number from 4 to 30'],
    [{ kind: 'choice', values: ['480p', '720p'] }, 'one of 480p, 720p'],
    [
      { kind: 'choice', values: Array.from({ length: 41 }, (_, n) => `v${n}`) as never },
      'one of 41 values',
    ],
    [{ kind: 'switch' }, 'true or false'],
    [SOUND, 'up to 3 recordings, audio/mpeg or audio/wav, at most 15 MiB each'],
    [{ ...SOUND, max: '1' }, 'one recording, audio/mpeg or audio/wav, at most 15 MiB'],
    [{ ...SOUND, modality: 'image', mediaTypes: ['image/jpeg'] }, 'up to 3 pictures, any type'],
  ] as const)('%o', (rule, words) => {
    expect(generationTaken(rule)).toBe(words)
  })

  it.each([
    [
      { kind: 'apart', one: ['firstFrame', 'lastFrame'], other: ['images'] },
      'firstFrame or lastFrame cannot be given together with images',
    ],
    [{ kind: 'needs', given: 'lastFrame', also: 'prompt' }, 'lastFrame needs prompt beside it'],
    [{ kind: 'some', of: ['prompt', 'images'] }, 'at least one of prompt, images is given'],
    [
      { kind: 'when', given: 'resolution', is: '1080p', limits: 'durationSeconds', among: ['8'] },
      'resolution 1080p takes durationSeconds 8 only',
    ],
  ] as const)('%o', (rule, words) => {
    expect(generationRuleText(rule)).toBe(words)
  })
})

it('says of each parameter what it was given and what the model takes', () => {
  const terms: GenerationProfileTerms = {
    maxProducts: '2',
    parameters: [
      { name: 'prompt', required: true, value: { kind: 'text', maxLength: '100' } },
      { name: 'count', required: false, value: { kind: 'integer', min: '1', max: '4' } },
      { name: 'audios', required: false, value: SOUND },
    ],
  }
  const wav = {
    storage: 'media',
    key: 'k',
    mediaType: 'audio/flac',
    bytes: '5',
    digest: `sha256:${'0'.repeat(64)}`,
  }
  const judged = judgeGeneration(terms, {
    prompt: 'x'.repeat(101),
    count: 3,
    audios: wav,
    images: [wav],
    style: 'bold',
  })
  expect('problems' in judged && judged.problems).toEqual([
    {
      parameter: 'audios',
      reason: 'media-type',
      text: 'audios was given one audio/flac; it takes up to 3 recordings, audio/mpeg or audio/wav, at most 15 MiB each',
    },
    {
      parameter: 'count',
      reason: 'over-max-products',
      text: 'count was given 3; it takes at most 2 products',
    },
    {
      parameter: 'images',
      reason: 'not-taken',
      text: 'this model has no images; it takes prompt, count, audios',
    },
    {
      parameter: 'prompt',
      reason: 'value',
      text: 'prompt was given text of 101 characters; it takes text, up to 100 characters',
    },
    {
      parameter: 'style',
      reason: 'unknown-parameter',
      text: 'style is no parameter of any model; this one takes prompt, count, audios',
    },
  ])
})
