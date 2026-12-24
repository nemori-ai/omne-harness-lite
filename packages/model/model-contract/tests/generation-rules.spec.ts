import { describe, expect, it } from 'vitest'
import {
  generationRuleText,
  generationTaken,
  judgeGeneration,
  type GenerationProfileTerms,
  type GenerationValueRule,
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
    [
      { kind: 'text', maxLength: '52000', otherMaxLength: '22000' },
      'text, up to 52000 ASCII characters or 22000 others, a mixed text in proportion',
    ],
    [{ kind: 'text', minLength: '10', maxLength: '20' }, 'text, 10 to 20 characters'],
    [{ kind: 'decimal', min: '0.5', max: '2' }, 'a number from 0.5 to 2'],
    [
      { kind: 'pairs', maxLength: '256' },
      'text, one pair a line as term = translation, each side up to 256 characters',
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

describe('a value held to its rule', () => {
  const takes = (value: GenerationValueRule, given: unknown): boolean =>
    'ok' in
    judgeGeneration(
      { maxProducts: '1', parameters: [{ name: 'x-own', required: false, value }] },
      { 'x-own': given },
    )
  const mixed = { kind: 'text', minLength: '2', maxLength: '10', otherMaxLength: '4' } as const
  const speed = { kind: 'decimal', min: '0.5', max: '2' } as const
  const pairs = { kind: 'pairs', maxLength: '3' } as const
  it.each<[GenerationValueRule, unknown, boolean]>([
    [mixed, 'a', false],
    [mixed, 'ab', true],
    [mixed, 'a'.repeat(10), true],
    [mixed, 'a'.repeat(11), false],
    [mixed, '字'.repeat(4), true],
    [mixed, '字'.repeat(5), false],
    [mixed, `${'a'.repeat(5)}字字`, true],
    [mixed, `${'a'.repeat(6)}字字`, false],
    [speed, 0.5, true],
    [speed, '1.25', true],
    [speed, 2, true],
    [speed, 1 / 3 + 0.5, true],
    [speed, '1.23456789', true],
    [speed, 2.0000001, true],
    [speed, 2.01, false],
    [speed, 0.49, false],
    [speed, '1e0', false],
    [speed, Number.NaN, false],
    [speed, 'fast', false],
    [pairs, 'a = b', true],
    [pairs, 'a=b\n\nc = d', true],
    [pairs, 'a = long', false],
    [pairs, 'a =', false],
    [pairs, 'no pair', false],
    [pairs, '\n', false],
  ])('%j given %j', (rule, given, taken) => {
    expect(takes(rule, given)).toBe(taken)
  })

  it('sends a number at six decimals, however many it was given with', () => {
    const parameters = [{ name: 'x-own', required: false, value: speed }] as const
    const sent = (given: unknown) =>
      judgeGeneration({ maxProducts: '1', parameters }, { 'x-own': given })
    expect(sent(1 / 3 + 0.5)).toEqual({ ok: [{ name: 'x-own', value: '0.833333' }] })
    expect(sent('1.50')).toEqual({ ok: [{ name: 'x-own', value: '1.5' }] })
  })

  it.each([
    ['x-speed', true],
    ['x-writeLyrics', true],
    ['x-', false],
    ['x-Speed', false],
    ['speed', false],
  ])('takes %s as a name a request may hold: %s', (name, taken) => {
    const answered = judgeGeneration({ maxProducts: '1', parameters: [] }, { [name]: 1 })
    expect('problems' in answered && answered.problems[0].reason).toBe(
      taken ? 'not-taken' : 'unknown-parameter',
    )
  })

  const TOO_HEAVY =
    'the media travel inside the request, 2 MiB in all; a picture counts after it is made to fit, at most 2000 px a side; these make 2097153 bytes'
  it('holds the sounds of a call to what the request carries, and never a picture', () => {
    const medium = (mediaType: string, bytes: string) => ({
      storage: 'media',
      key: 'k',
      mediaType,
      bytes,
      digest: `sha256:${'0'.repeat(64)}`,
    })
    const sent = (inlineBytes: string | undefined, sounds: readonly string[], picture: string) =>
      judgeGeneration(
        {
          maxProducts: '1',
          ...(inlineBytes === undefined ? {} : { inlineBytes }),
          parameters: [
            { name: 'audios', required: false, value: SOUND },
            {
              name: 'images',
              required: false,
              value: { ...SOUND, modality: 'image', mediaTypes: ['image/png'] },
            },
          ],
        },
        {
          audios: sounds.map(bytes => medium('audio/wav', bytes)),
          images: medium('image/png', picture),
        },
      )
    expect(sent('2097152', ['1048576', '1048576'], '9')).toHaveProperty('ok')
    expect(sent('2097152', ['1'], '99999999')).toHaveProperty('ok')
    expect(sent(undefined, ['9999999', '9999999'], '9')).toHaveProperty('ok')
    expect(sent('2097152', ['1048576', '1048577'], '9')).toEqual({
      problems: [
        {
          parameter: 'audios',
          reason: 'too-large',
          text: TOO_HEAVY,
          given: null,
          takes: TOO_HEAVY,
        },
      ],
    })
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
      given: 'one audio/flac',
      takes: 'it takes up to 3 recordings, audio/mpeg or audio/wav, at most 15 MiB each',
    },
    {
      parameter: 'count',
      reason: 'over-max-products',
      text: 'count was given 3; it takes at most 2 products',
      given: '3',
      takes: 'it takes at most 2 products',
    },
    {
      parameter: 'images',
      reason: 'not-taken',
      text: 'this model has no images; it takes prompt, count, audios',
      given: null,
      takes: 'this model has no images; it takes prompt, count, audios',
    },
    {
      parameter: 'prompt',
      reason: 'value',
      text: 'prompt was given text of 101 characters; it takes text, up to 100 characters',
      given: 'text of 101 characters',
      takes: 'it takes text, up to 100 characters',
    },
    {
      parameter: 'style',
      reason: 'unknown-parameter',
      text: 'style is no parameter of any model; this one takes prompt, count, audios',
      given: null,
      takes: 'style is no parameter of any model; this one takes prompt, count, audios',
    },
  ])
  const path = judgeGeneration(terms, { prompt: 'x', audios: '/tmp/a.wav' })
  expect('problems' in path && path.problems.map(({ given, takes }) => [given, takes])).toEqual([
    [
      '"/tmp/a.wav"',
      'it takes up to 3 recordings, audio/mpeg or audio/wav, at most 15 MiB each, by its content reference; Files open gives one for a file',
    ],
  ])
})
