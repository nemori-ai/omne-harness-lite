import { expect, it } from 'vitest'
import { judgeGeneration, type GenerationProfileTerms } from '../src/index.ts'

const media = (modality: 'image' | 'voice' | 'video', max: string, type: string) =>
  ({ kind: 'media', modality, max, maxBytes: '10', mediaTypes: [type] }) as const
const TERMS: GenerationProfileTerms = {
  maxProducts: '1',
  parameters: [
    { name: 'prompt', required: false, value: { kind: 'text', maxLength: '5' } },
    { name: 'resolution', required: false, value: { kind: 'choice', values: ['720p', '1080p'] } },
    { name: 'durationSeconds', required: true, value: { kind: 'choice', values: ['4', '8'] } },
    { name: 'firstFrame', required: false, value: media('image', '1', 'image/jpeg') },
    { name: 'lastFrame', required: false, value: media('image', '1', 'image/jpeg') },
    { name: 'images', required: false, value: media('image', '2', 'image/jpeg') },
    { name: 'audios', required: false, value: media('voice', '3', 'audio/mpeg') },
    { name: 'sourceVideo', required: false, value: media('video', '1', 'video/mp4') },
  ],
  rules: [
    { kind: 'apart', one: ['firstFrame', 'lastFrame'], other: ['images'] },
    { kind: 'needs', given: 'lastFrame', also: 'firstFrame' },
    { kind: 'some', of: ['prompt', 'images'] },
    {
      kind: 'when',
      given: 'resolution',
      is: '1080p',
      limits: 'durationSeconds',
      among: ['8'],
    },
  ],
}

// The table the judge is held to, written apart from it: what each name and value answers.
const MEDIA: Readonly<
  Record<string, readonly [modality: string, max: number, sent: string | null]>
> = {
  firstFrame: ['image', 1, null],
  lastFrame: ['image', 1, null],
  images: ['image', 2, null],
  audios: ['voice', 3, 'audio/mpeg'],
  sourceVideo: ['video', 1, 'video/mp4'],
}
const TYPES: Readonly<Record<string, string>> = {
  'image/png': 'image',
  'audio/mpeg': 'voice',
  'audio/wav': 'voice',
  'video/mp4': 'video',
  'video/quicktime': 'video',
}
type Item = Readonly<{ mediaType: string; bytes: string }>
type Given = Readonly<Record<string, unknown>>

function mediaAnswer(name: string, value: unknown): string | null {
  const rule = MEDIA[name]
  if (rule === undefined) return null
  const [modality, max, sent] = rule
  const list = (Array.isArray(value) ? value : [value]) as Item[]
  if (list.length === 0 || list.some(each => typeof each !== 'object')) return 'value'
  if (list.length > max) return 'too-many'
  if (list.some(each => TYPES[each.mediaType] !== modality)) return 'modality'
  if (sent !== null && list.some(each => each.mediaType !== sent)) return 'media-type'
  return sent !== null && list.some(each => Number(each.bytes) > 10) ? 'too-large' : null
}

function valueAnswer(name: string, value: unknown): string | null {
  if (name === 'clips') return 'unknown-parameter'
  if (name === 'seed') return 'not-taken'
  if (name === 'prompt') return typeof value === 'string' && value.length <= 5 ? null : 'value'
  if (name === 'resolution') return value === '720p' || value === '1080p' ? null : 'value'
  if (name === 'durationSeconds') return ['4', '8', 4, 8].includes(value as string) ? null : 'value'
  return mediaAnswer(name, value)
}

function relations(given: Given): string[] {
  const has = (name: string) => name in given
  const long = given['durationSeconds']
  return [
    (has('firstFrame') || has('lastFrame')) && has('images') ? ['images relation'] : [],
    has('lastFrame') && !has('firstFrame') ? ['firstFrame relation'] : [],
    !has('prompt') && !has('images') ? ['prompt relation'] : [],
    given['resolution'] === '1080p' && has('durationSeconds') && String(long) !== '8'
      ? ['durationSeconds relation']
      : [],
  ].flat()
}

function oracle(given: Given): string[] {
  const values = Object.keys(given).flatMap(name => {
    const answer = valueAnswer(name, given[name])
    return answer === null ? [] : [`${name} ${answer}`]
  })
  const missing = 'durationSeconds' in given ? [] : ['durationSeconds missing']
  return [...values, ...missing, ...relations(given)].toSorted()
}

function random(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

it('names every way a mix of parameters is not as declared, at once, and takes it only when there is none', () => {
  const next = random(20261224)
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T
  const reference = (index: number) => ({
    storage: 'local',
    key: `k${String(index)}`,
    mediaType: pick(Object.keys(TYPES)),
    bytes: pick(['9', '11']),
    digest: `sha256:${String(index).padEnd(64, '0')}`,
  })
  const plain: Readonly<Record<string, readonly unknown[]>> = {
    prompt: ['a cat', 'a cat on a roof', 7],
    resolution: ['720p', '1080p', '4K'],
    durationSeconds: ['4', '8', 8, 5],
    seed: ['1'],
    clips: ['x'],
  }
  const kinds = new Set<string>()
  let taken = 0
  for (let round = 0; round < 6000; round += 1) {
    const given: Record<string, unknown> = {}
    for (const [name, values] of Object.entries(plain))
      if (next() < (name === 'seed' || name === 'clips' ? 0.1 : 0.7)) given[name] = pick(values)
    for (const name of Object.keys(MEDIA)) {
      if (next() < 0.75) continue
      const count = Math.floor(next() * 4)
      given[name] =
        next() < 0.1 ? 'not a reference' : Array.from({ length: count }, (_, at) => reference(at))
    }
    const judged = judgeGeneration(TERMS, given)
    const answered =
      'ok' in judged ? [] : judged.problems.map(each => `${each.parameter} ${each.reason}`)
    const expected = oracle(given)
    expect(answered.toSorted(), JSON.stringify(given)).toEqual(expected)
    for (const each of expected) kinds.add(each)
    if ('ok' in judged) {
      taken += 1
      expect(judged.ok.map(each => each.name)).toEqual(Object.keys(given).toSorted())
    }
  }
  expect(taken).toBeGreaterThan(50)
  for (const reason of ['relation', 'missing', 'media-type', 'too-large', 'too-many', 'modality'])
    expect([...kinds].some(each => each.endsWith(` ${reason}`))).toBe(true)
  expect([...kinds].filter(each => each.endsWith('relation'))).toHaveLength(4)
})
