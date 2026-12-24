import { describe, expect, it } from 'vitest'
import {
  GENERATION_MEDIA,
  GENERATION_PARAMETERS,
  GENERATION_REPRESENTATION,
  generationInputOf,
  judgeGenerationMedia,
  profileProblems,
  type GenerationModelRequest,
  type GenerationMediaModality,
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
  value: {
    kind: 'media',
    modality: 'image',
    max: '16',
    maxBytes: '10485760',
    mediaTypes: ['image/png'],
  },
} as const

describe('a generation profile', () => {
  it('passes the checks as declared, whether it makes a medium or words, with or without a parameter that takes images', () => {
    expect(profileProblems(IMAGE)).toEqual([])
    expect(profileProblems({ ...IMAGE, output: ['text'] })).toEqual([])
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
    ['an output that is no modality', { output: ['file'] }, ['output']],
    ['no text input', { input: ['image'] }, ['input']],
    ['no products', { maxProducts: '0' }, ['maxProducts']],
    ['no upstream span', { deadlineMs: '0' }, ['deadlineMs']],
    ['an upstream span not in milliseconds', { deadlineMs: '1h' }, ['deadlineMs']],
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
        parameters: [
          { ...IMAGES, value: { ...IMAGES.value, maxBytes: '0', mediaTypes: ['any/type'] } },
        ],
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
    sendBy: '2026-12-03T03:00:00.000Z',
    deadlineMs: '900000',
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
    ['no instant to be sent by', { sendBy: '' }, 'sendBy', 'value'],
    ['an instant to be sent by that is no instant', { sendBy: 'soon' }, 'sendBy', 'value'],
    ['an upstream span that is no decimal', { deadlineMs: 900000 }, 'deadlineMs', 'integer'],
    ['an upstream span of nothing', { deadlineMs: '0' }, 'deadlineMs', 'integer'],
  ])('refuses %s', (_case, change, field, reason) => {
    const judged = judgeFixedModelRequest({ ...fixed, ...change })
    expect(judged).toEqual({ failure: { field: `/${field}`, reason } })
  })

  it('refuses a deadline fixed as an instant at preparation', () => {
    const judged = judgeFixedModelRequest({ ...fixed, deadline: '2026-12-03T03:15:00.000Z' })
    expect(judged).toEqual({ failure: { field: '', reason: 'unknown-field' } })
  })
})

const media = (
  name: 'images' | 'videos' | 'audios' | 'sourceVideo',
  modality: GenerationMediaModality,
) =>
  ({
    name,
    required: false,
    value: { kind: 'media', modality, max: '2', maxBytes: '10485760', mediaTypes: ['any/type'] },
  }) as const

describe('what a generation model takes in', () => {
  it('starts with text, then each modality a media parameter declares, once, in the order image, voice, video', () => {
    expect(generationInputOf(IMAGE.parameters)).toEqual(['text'])
    expect(
      generationInputOf([
        { name: 'prompt', required: true, value: { kind: 'text', maxLength: '32000' } },
        media('videos', 'video'),
        media('audios', 'voice'),
        IMAGES,
      ]),
    ).toEqual(['text', 'image', 'voice', 'video'])
  })

  it('names one modality for each media parameter of the vocabulary, and none for the others', () => {
    expect(GENERATION_MEDIA).toEqual({
      images: 'image',
      firstFrame: 'image',
      lastFrame: 'image',
      videos: 'video',
      audios: 'voice',
      sourceVideo: 'video',
      sourceAudio: 'voice',
    })
    expect(
      Object.keys(GENERATION_MEDIA).every(name =>
        GENERATION_PARAMETERS.some(each => each === name),
      ),
    ).toBe(true)
  })

  it.each([
    ['a video parameter while the input says image', { input: ['text', 'image'] }, ['input']],
    [
      'a video in the input without a parameter that takes one',
      { input: ['text', 'video'] },
      ['input'],
    ],
    [
      'a video parameter declared as taking images',
      {
        input: ['text', 'image'],
        parameters: [...IMAGE.parameters, media('videos', 'image')],
      },
      ['parameters.3'],
    ],
    [
      'a video to work on that may be two',
      {
        input: ['text', 'video'],
        parameters: [...IMAGE.parameters, media('sourceVideo', 'video')],
      },
      ['parameters.3'],
    ],
    [
      'a rule that names a parameter the model does not have',
      { rules: [{ kind: 'needs', given: 'lastFrame', also: 'prompt' }] },
      ['rules.0'],
    ],
    [
      'two sets kept apart that share a parameter',
      { rules: [{ kind: 'apart', one: ['prompt'], other: ['prompt'] }] },
      ['rules.0'],
    ],
    [
      'a voice parameter declared as taking videos',
      {
        input: ['text', 'video'],
        parameters: [...IMAGE.parameters, media('audios', 'video')],
      },
      ['parameters.3'],
    ],
    [
      'a video parameter of the right modality while the input names an image in its place',
      { input: ['text', 'image'], parameters: [...IMAGE.parameters, media('videos', 'video')] },
      ['input'],
    ],
    [
      'a media parameter declared with a rule that takes no media',
      {
        parameters: [
          ...IMAGE.parameters,
          { name: 'videos', required: false, value: { kind: 'text', maxLength: '10' } },
        ],
      },
      ['parameters.3'],
    ],
    [
      'a prompt declared as taking media',
      {
        parameters: [
          {
            name: 'prompt',
            required: true,
            value: {
              kind: 'media',
              modality: 'video',
              max: '1',
              maxBytes: '1',
              mediaTypes: ['any/type'],
            },
          },
        ],
        input: ['text', 'video'],
      },
      ['parameters.0'],
    ],
  ])('answers %s', (_case, change, fields) => {
    expect(profileProblems({ ...IMAGE, ...change } as never)).toEqual(fields)
  })
})

describe('the media a parameter gives, held to its rule', () => {
  const RULE = {
    kind: 'media',
    modality: 'image',
    max: '2',
    maxBytes: '10485760',
    mediaTypes: ['image/png'],
  } as const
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

  it.each([
    ['a video for a video rule', { ...RULE, modality: 'video' as const }, 'video/mp4'],
    ['a recording for a voice rule', { ...RULE, modality: 'voice' as const }, 'audio/mpeg'],
    ['a picture for an image rule', RULE, 'image/png'],
  ])('takes %s, and refuses the other two modalities', (_, rule, mediaType) => {
    const own = ref('own', mediaType)
    expect(judgeGenerationMedia(rule, own)).toEqual({ ok: [own] })
    for (const other of ['image/png', 'audio/mpeg', 'video/mp4'])
      if (other !== mediaType)
        expect(judgeGenerationMedia(rule, ref('x', other))).toEqual({ failure: 'modality' })
  })
})
