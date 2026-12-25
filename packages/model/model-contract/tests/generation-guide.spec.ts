import { describe, expect, it } from 'vitest'
import {
  generationExample,
  generationGuideProblems,
  nearestGenerationExample,
  type GenerationGuide,
  type GenerationNote,
  type GenerationProfileTerms,
  type GenerationTask,
} from '../src/index.ts'

const picture = (max: string) =>
  ({ kind: 'media', modality: 'image', max, maxBytes: '9', mediaTypes: ['image/png'] }) as const
const TERMS: GenerationProfileTerms = {
  maxProducts: '1',
  parameters: [
    { name: 'prompt', required: true, value: { kind: 'text', maxLength: '50' } },
    { name: 'firstFrame', required: false, value: picture('1') },
    { name: 'images', required: false, value: picture('3') },
    { name: 'seed', required: false, value: { kind: 'integer', min: '0', max: '9' } },
  ],
  rules: [{ kind: 'apart', one: ['firstFrame'], other: ['images'] }],
}
const note = (says: string, over: object = {}): GenerationNote => ({
  says,
  basis: { kind: 'documented', on: '2026-12-24', at: 'https://a.example/b', ...over } as never,
})
const GUIDE: GenerationGuide = {
  tasks: [
    { task: 'text-to-video', parameters: { prompt: 'rain', seed: 1 } },
    { task: 'frames-to-video', parameters: { prompt: 'turn', firstFrame: 1 } },
    { task: 'references-to-video', parameters: { prompt: 'follow', images: 2 } },
  ],
  media: { firstFrame: [note('it opens on it')], images: [note('it follows them')] },
  leftOut: [],
  prompt: [],
  pitfalls: [],
  cost: [note('little')],
}

describe('the guide of a generation model', () => {
  it('writes an example as a call takes it, a word where each medium goes', () => {
    expect(GUIDE.tasks.map(each => generationExample(TERMS, each.parameters))).toEqual([
      { prompt: 'rain', seed: 1 },
      { prompt: 'turn', firstFrame: '<firstFrame reference 1>' },
      { prompt: 'follow', images: ['<images reference 1>', '<images reference 2>'] },
    ])
  })

  it.each([
    [{ prompt: 'x' }, 'rain'],
    [{ seed: 11 }, 'rain'],
    [{ prompt: 'x', seed: 11, firstFrame: {} }, 'turn'],
    [{ images: [{}], seed: 11 }, 'follow'],
    [{ seed: 1, videos: [{}] }, 'rain'],
  ])('answers %j with the example that shares its media', (given, prompt) => {
    const [first, second, third] = GUIDE.tasks as readonly [GenerationTask, ...GenerationTask[]]
    const turned = { ...GUIDE, tasks: [third, second, first] } as GenerationGuide
    for (const guide of [GUIDE, turned])
      expect(nearestGenerationExample(TERMS, guide, given)).toMatchObject({ prompt })
  })

  it('reads a film given as a reference as the one to work on, when that one is missing', () => {
    const film = { ...picture('4'), modality: 'video', mediaTypes: ['video/mp4'] } as const
    const terms: GenerationProfileTerms = {
      maxProducts: '1',
      parameters: [
        { name: 'sourceVideo', required: true, value: { ...film, max: '1' } },
        { name: 'videos', required: false, value: film },
        { name: 'images', required: false, value: picture('3') },
        { name: 'prompt', required: true, value: { kind: 'text', maxLength: '50' } },
      ],
    }
    const tasks = [
      {
        task: 'edit-video-by-references',
        parameters: { sourceVideo: 1, videos: 1, images: 1, prompt: 'by' },
      },
      { task: 'edit-video', parameters: { sourceVideo: 1, prompt: 'plain' } },
    ] as const
    const near = (given: Readonly<Record<string, unknown>>) =>
      nearestGenerationExample(terms, { ...GUIDE, tasks }, given)
    expect(near({ videos: [{}], prompt: 'x' })).toMatchObject({ prompt: 'plain' })
    expect(near({ sourceVideo: {}, videos: [{}], prompt: 'x' })).toMatchObject({ prompt: 'by' })
  })

  it('asks a word on every parameter only this model has', () => {
    const own = { name: 'x-speed', required: false, value: { kind: 'switch' } } as const
    const terms = { ...TERMS, parameters: [...TERMS.parameters, own] }
    expect(generationGuideProblems(terms, GUIDE)).toEqual(['x-speed is not explained'])
    const said = { ...GUIDE, own: { 'x-speed': [note('how fast')] } }
    expect(generationGuideProblems(terms, said)).toEqual([])
    expect(generationGuideProblems(TERMS, said)).toEqual(['x-speed is explained and not declared'])
  })

  it.each<[string, Partial<GenerationGuide>, string]>([
    [
      'an example its model would refuse',
      { tasks: [...GUIDE.tasks, { task: 'edit-image', parameters: { prompt: 'x', seed: 10 } }] },
      'edit-image: seed was given 10; it takes a whole number from 0 to 9',
    ],
    [
      'an example against a rule between parameters',
      {
        tasks: [
          ...GUIDE.tasks,
          { task: 'edit-image', parameters: { prompt: 'x', firstFrame: 1, images: 1 } },
        ],
      },
      'edit-image: firstFrame cannot be given together with images',
    ],
    [
      'a medium in no task',
      { tasks: [GUIDE.tasks[0], GUIDE.tasks[1] as never] },
      'images is in no task',
    ],
    [
      'a medium left unexplained',
      { media: { images: [note('it follows them')] } },
      'firstFrame is not explained',
    ],
    [
      'a medium the model does not take',
      { media: { ...GUIDE.media, audios: [note('x')] } },
      'audios is explained and not declared',
    ],
    ['no cost', { cost: [] }, 'no cost is given'],
    ['a day that is none', { prompt: [note('a', { on: 'today' })] }, 'a note without its basis: a'],
    [
      'a source without address',
      { leftOut: [note('b', { at: 'docs' })] },
      'a note without its basis: b',
    ],
    ['an empty note', { pitfalls: [note(' ')] }, 'a note without its basis:  '],
    ['an empty question', { notFound: [''] }, 'an empty question'],
  ])('finds %s', (_case, over, problem) => {
    expect(generationGuideProblems(TERMS, GUIDE)).toEqual([])
    expect(generationGuideProblems(TERMS, { ...GUIDE, ...over })).toEqual([problem])
  })
})
