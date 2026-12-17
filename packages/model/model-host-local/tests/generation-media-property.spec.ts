import type { ModelProfile } from '@omne-harness/model-contract'
import { expect, it } from 'vitest'
import { judgeGenerationParameters } from '../src/generation-preparation.ts'

const adoption = { owner: 'tests', name: 'lab/remix', revision: '1', digest: '4'.repeat(64) }
const media = (modality: 'image' | 'voice' | 'video', max: string) =>
  ({ kind: 'media', modality, max, maxBytes: '52428800' }) as const
const PROFILE = {
  identity: { scope: { kind: 'factory' }, kind: 'generation', route: 'lab/remix' },
  adoption,
  revision: '1',
  updatedAt: '2026-12-16T00:00:00Z',
  availability: 'active',
  definition: {
    kind: 'generation',
    suppliers: [{ adoption, provider: 'openrouter', model: 'lab/remix' }],
    fallback: false,
    input: ['text', 'image', 'voice', 'video'],
    output: ['video'],
    retryPolicy: adoption,
    maxProducts: '1',
    parameters: [
      { name: 'prompt', required: true, value: { kind: 'text', maxLength: '200' } },
      { name: 'images', required: false, value: media('image', '2') },
      { name: 'audios', required: false, value: media('voice', '3') },
      { name: 'videos', required: false, value: media('video', '1') },
    ],
  },
} as unknown as ModelProfile<'generation'>

// The table the preparation is held to, written apart from it: what each name and value answers.
const DECLARED: Readonly<Record<string, Readonly<{ modality: string; max: number }>>> = {
  images: { modality: 'image', max: 2 },
  audios: { modality: 'voice', max: 3 },
  videos: { modality: 'video', max: 1 },
}
const VOCABULARY = new Set(['images', 'firstFrame', 'lastFrame', 'videos', 'audios', 'prompt'])
const TYPES: Readonly<Record<string, string>> = {
  'image/png': 'image',
  'audio/mpeg': 'voice',
  'video/mp4': 'video',
}

function oracle(given: Readonly<Record<string, unknown>>): string {
  for (const name of Object.keys(given).sort()) {
    if (name === 'prompt') continue
    if (!VOCABULARY.has(name)) return `invalid parameters/${name} unknown-parameter`
    const rule = DECLARED[name]
    if (rule === undefined) return `unsupported parameters/${name}`
    const value = given[name]
    const list = Array.isArray(value) ? value : [value]
    if (list.length === 0 || list.some(each => typeof each !== 'object' || each === null))
      return `invalid parameters/${name} value`
    if (list.length > rule.max) return `invalid parameters/${name} too-many`
    if (list.some(each => TYPES[(each as { mediaType: string }).mediaType] !== rule.modality))
      return `invalid parameters/${name} modality`
  }
  return `ok ${Object.keys(given).sort().join(',')}`
}

function answer(judged: ReturnType<typeof judgeGenerationParameters>): string {
  if ('ok' in judged) return `ok ${judged.ok.map(each => each.name).join(',')}`
  const { failure } = judged
  return failure.kind === 'invalid'
    ? `invalid ${failure.field} ${failure.reason}`
    : `${failure.kind} ${'field' in failure ? failure.field : ''}`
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

it('answers every mix of media parameters as the table says: name, declaration, shape, count and modality', () => {
  const next = random(20261216)
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)] as T
  const names = ['images', 'audios', 'videos', 'firstFrame', 'clips']
  const reference = (index: number) => ({
    storage: 'local',
    key: `k${String(index)}`,
    mediaType: pick(Object.keys(TYPES)),
    bytes: '9',
    digest: `sha256:${String(index).padEnd(64, '0')}`,
  })
  const seen = new Set<string>()
  const answers = new Set<string>()
  for (let round = 0; round < 3000; round += 1) {
    const given: Record<string, unknown> = { prompt: 'a cat' }
    for (const name of names) {
      if (next() < 0.5) continue
      const count = Math.floor(next() * 4)
      const shape = next()
      given[name] =
        shape < 0.1
          ? 'not a reference'
          : shape < 0.4 && count === 1
            ? reference(round)
            : Array.from({ length: count }, (_, at) => reference(round * 10 + at))
    }
    seen.add(JSON.stringify(given))
    const expected = oracle(given)
    answers.add(
      expected
        .split(' ')
        .slice(0, 1)
        .concat(expected.split(' ').at(-1) ?? '')
        .join(' '),
    )
    expect(answer(judgeGenerationParameters(PROFILE, given))).toBe(expected)
  }
  console.log(
    `media parameter mixes: ${String(seen.size)} distinct inputs, ${String(answers.size)} kinds of answer`,
  )
  expect(seen.size).toBeGreaterThan(2500)
  expect(answers.size).toBeGreaterThan(6)
})
