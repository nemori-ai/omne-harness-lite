import { describe, expect, it } from 'vitest'
import {
  GENERATION_REPRESENTATION,
  judgeGenerationMedia,
  profileProblems,
  type GenerationModelRequest,
  type ModelProfileDefinition,
} from '../src/index.ts'
import {
  judgeFixedModelRequest,
  requestHead,
  requestRepresentation,
} from '../src/provider/index.ts'
import { request } from './scripted-support.ts'

const adoption = { owner: 'tests', name: 'profile', revision: '1', digest: '0'.repeat(64) }
const supplier = { adoption, provider: 'openrouter', model: 'lab/image' } as never

const IMAGE: ModelProfileDefinition<'generation'> = {
  kind: 'generation',
  suppliers: [supplier],
  fallback: false,
  input: ['text'],
  output: ['image'],
  retryPolicy: adoption,
  maxProducts: '4',
  parameters: [
    { name: 'prompt', required: true, value: { kind: 'text', maxLength: '32000' } },
    { name: 'count', required: false, value: { kind: 'integer', min: '1', max: '4' } },
    { name: 'quality', required: false, value: { kind: 'choice', values: ['low', 'high'] } },
  ],
}

const IMAGES = {
  name: 'images',
  required: false,
  value: { kind: 'media', modality: 'image', max: '16', maxBytes: '10485760' },
} as const

describe('a generation profile', () => {
  it('passes the checks as declared, with or without a parameter that takes images', () => {
    expect(profileProblems(IMAGE)).toEqual([])
    expect(
      profileProblems({
        ...IMAGE,
        input: ['text', 'image'],
        parameters: [...IMAGE.parameters, IMAGES],
      }),
    ).toEqual([])
  })

  it.each([
    ['two outputs', { output: ['image', 'voice'] }, ['output']],
    ['a text output', { output: ['text'] }, ['output']],
    ['no text input', { input: ['image'] }, ['input']],
    ['no products', { maxProducts: '0' }, ['maxProducts']],
    [
      'a parameter declared twice',
      { parameters: [...IMAGE.parameters, IMAGE.parameters[0]] },
      ['parameters.3'],
    ],
    [
      'a range upside down',
      {
        parameters: [
          { name: 'seed', required: false, value: { kind: 'integer', min: '9', max: '1' } },
        ],
      },
      ['parameters.0'],
    ],
    [
      'a choice repeated',
      {
        parameters: [
          { name: 'voice', required: false, value: { kind: 'choice', values: ['a', 'a'] } },
        ],
      },
      ['parameters.0'],
    ],
    [
      'a text of no length',
      { parameters: [{ name: 'text', required: true, value: { kind: 'text', maxLength: '0' } }] },
      ['parameters.0'],
    ],
    [
      'images taken in without a parameter that takes them',
      { input: ['text', 'image'] },
      ['input'],
    ],
    [
      'a parameter that takes images while the input has none',
      { parameters: [...IMAGE.parameters, IMAGES] },
      ['input'],
    ],
    [
      'a media parameter of no count',
      {
        input: ['text', 'image'],
        parameters: [{ ...IMAGES, value: { ...IMAGES.value, max: '0' } }],
      },
      ['parameters.0'],
    ],
    [
      'a media parameter of no bytes',
      {
        input: ['text', 'image'],
        parameters: [{ ...IMAGES, value: { ...IMAGES.value, maxBytes: '0' } }],
      },
      ['parameters.0'],
    ],
  ])('names the field for %s', (_case, change, fields) => {
    expect(profileProblems({ ...IMAGE, ...change } as never)).toEqual(fields)
  })
})

describe('a generation request', () => {
  const { profile, suppliers, fallback, retryPolicy, source } = request
  const fixed: GenerationModelRequest = {
    kind: 'generation',
    profile,
    suppliers,
    fallback,
    retryPolicy,
    source,
    parameters: [
      { name: 'count', value: '2' },
      { name: 'prompt', value: 'a red square' },
    ],
    deadline: '2026-12-03T03:00:00.000Z',
  }

  it('keeps the references of a media parameter as written, in their order, and no bytes', () => {
    const image = {
      storage: 'media',
      key: 'objects/aa/bike.png',
      mediaType: 'image/png',
      bytes: '1523492',
      digest: `sha256:${'a'.repeat(64)}`,
    }
    const second = { ...image, key: 'objects/bb/boat.jpg', mediaType: 'image/jpeg' }
    const withImages: GenerationModelRequest = {
      ...fixed,
      parameters: [
        { name: 'count', value: '2' },
        { name: 'images', value: [second, image] },
        { name: 'prompt', value: 'a red square' },
      ],
    }
    expect(judgeFixedModelRequest(withImages)).toEqual({ ok: withImages })
    expect(requestRepresentation(withImages)).toEqual(GENERATION_REPRESENTATION)
  })

  it('is kept as written, has its own representation, and its head leaves the parameters out', () => {
    expect(judgeFixedModelRequest(fixed)).toEqual({ ok: fixed })
    expect(requestRepresentation(fixed)).toEqual(GENERATION_REPRESENTATION)
    const { parameters: _parameters, ...head } = fixed
    expect(requestHead(fixed)).toEqual(head)
  })

  it('keeps a switch as the boolean it was given', () => {
    const withSwitch: GenerationModelRequest = {
      ...fixed,
      parameters: [{ name: 'audio', value: false }, ...fixed.parameters],
    }
    expect(judgeFixedModelRequest(withSwitch)).toEqual({ ok: withSwitch })
  })

  it.each([
    [
      'parameters out of order',
      { parameters: [...fixed.parameters].reverse() },
      'parameters',
      'value',
    ],
    [
      'a name off the vocabulary',
      { parameters: [{ name: 'style', value: 'x' }] },
      'parameters/0/name',
      'value',
    ],
    [
      'a number for a value',
      { parameters: [{ name: 'count', value: 2 }] },
      'parameters/0/value',
      'type',
    ],
    [
      'no media in a media value',
      { parameters: [{ name: 'images', value: [] }] },
      'parameters/0/value',
      'value',
    ],
    [
      'a media value that is no reference',
      { parameters: [{ name: 'images', value: [{ key: 'objects/aa/bike.png' }] }] },
      'parameters/0/value',
      'value',
    ],
    ['no deadline', { deadline: '' }, 'deadline', 'value'],
    ['a deadline that is no instant', { deadline: 'soon' }, 'deadline', 'value'],
  ])('refuses %s', (_case, change, field, reason) => {
    const judged = judgeFixedModelRequest({ ...fixed, ...change })
    expect(judged).toEqual({ failure: { field: `/${field}`, reason } })
  })
})

describe('the media a parameter gives, held to its rule', () => {
  const RULE = { kind: 'media', modality: 'image', max: '2', maxBytes: '10485760' } as const
  const ref = (key: string, mediaType = 'image/png') => ({
    storage: 'local',
    key,
    mediaType,
    bytes: '3',
    digest: `sha256:${key.padEnd(64, '0')}`,
  })

  it('takes one reference as a list of one, and a list in its order', () => {
    expect(judgeGenerationMedia(RULE, ref('a'))).toEqual({ ok: [ref('a')] })
    expect(judgeGenerationMedia(RULE, [ref('b'), ref('a')])).toEqual({ ok: [ref('b'), ref('a')] })
  })

  it.each([
    ['no reference', 'value', 'a lighthouse'],
    ['an empty list', 'value', []],
    ['a list with one bad member', 'value', [ref('a'), { key: 'b' }]],
    ['more than the rule allows', 'too-many', [ref('a'), ref('b'), ref('c')]],
    ['a medium of another modality', 'modality', [ref('a'), ref('v', 'video/mp4')]],
  ])('answers %s with %s', (_, failure, given) => {
    expect(judgeGenerationMedia(RULE, given)).toEqual({ failure })
  })
})
