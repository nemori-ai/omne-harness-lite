import { decodeProviderName } from '@omne-harness/model-contract'
import { expect, it } from 'vitest'
import { officialCatalog } from '../src/official-catalog.ts'
import { officialProfiles } from '../src/official-profiles.ts'

const openrouter = (() => {
  const decoded = decodeProviderName('openrouter')
  if (!('ok' in decoded)) throw new Error('provider name')
  return decoded.ok
})()

it('lists one catalog model per official profile of the provider, by the name the provider gives it', () => {
  const catalog = officialCatalog(openrouter, () => false)
  const models = catalog.map(entry => entry.model)
  const retryPolicy = { owner: 'tests', name: 'retry', revision: '1', digest: '0'.repeat(64) }
  const profiles = officialProfiles({ retryPolicy, compactionTriggerPercent: '80' }).filter(
    profile => profile.suppliers[0].provider === openrouter,
  )
  expect(models.toSorted()).toEqual(profiles.map(profile => profile.suppliers[0].model).toSorted())
  expect(new Set(models).size).toBe(models.length)
  expect(catalog.filter(entry => entry.kind === 'llm')).toHaveLength(
    profiles.filter(profile => profile.kind === 'llm').length,
  )
  expect(catalog.filter(entry => entry.kind === 'generation')).toEqual([
    {
      kind: 'generation',
      model: 'openai/gpt-image-2.6-flare',
      title: 'openai/gpt-image-2.6-flare',
      input: ['text'],
      output: ['image'],
      maxProducts: '1',
      enabled: false,
    },
    {
      kind: 'generation',
      model: 'google/veo-3.1-lite',
      title: 'google/veo-3.1-lite',
      input: ['text'],
      output: ['video'],
      maxProducts: '1',
      enabled: false,
    },
    {
      kind: 'generation',
      model: 'google/gemini-3.8-flash-tts',
      title: 'google/gemini-3.8-flash-tts',
      input: ['text'],
      output: ['voice'],
      maxProducts: '1',
      enabled: false,
    },
    {
      kind: 'generation',
      model: 'bytedance-seed/seedream-5-5',
      title: 'bytedance-seed/seedream-5-5',
      input: ['text'],
      output: ['image'],
      maxProducts: '1',
      enabled: false,
    },
    {
      kind: 'generation',
      model: 'bytedance/seedance-2.5',
      title: 'bytedance/seedance-2.5',
      input: ['text'],
      output: ['video'],
      maxProducts: '1',
      enabled: false,
    },
    {
      kind: 'generation',
      model: 'bytedance-seed/seed-tts-3-0',
      title: 'bytedance-seed/seed-tts-3-0',
      input: ['text'],
      output: ['voice'],
      maxProducts: '1',
      enabled: false,
    },
    {
      kind: 'generation',
      model: 'bytedance-seed/seed-audio-1-5',
      title: 'bytedance-seed/seed-audio-1-5',
      input: ['text'],
      output: ['voice'],
      maxProducts: '1',
      enabled: false,
    },
  ])
  expect(catalog.filter(entry => entry.kind === 'decisions')).toEqual([
    {
      kind: 'decisions',
      model: 'openai/gpt-6-luna-decisions',
      title: 'openai/gpt-6-luna-decisions',
      input: ['text'],
      output: ['text'],
      maxQuestions: '200',
      enabled: false,
    },
    {
      kind: 'decisions',
      model: 'typesafe/jev-1.13',
      title: 'typesafe/jev-1.13',
      input: ['text'],
      output: ['text'],
      enabled: false,
    },
    expect.objectContaining({ kind: 'decisions', model: 'typesafe/jev-1.14' }),
  ])
  expect(models).toContain('anthropic/claude-opus-5.5')
  expect(models).toContain('z-ai/glm-5.3-prime')
  expect(catalog.every(entry => entry.title === entry.model)).toBe(true)
})

it('takes the modalities, the window and the reasoning efforts from the profile', () => {
  const catalog = officialCatalog(openrouter, () => false)
  const omni = catalog.find(entry => entry.model === 'qwen/qwen3.8-omni-flash')
  expect(omni?.input).toContain('voice')
  const sol = catalog.find(entry => entry.model === 'openai/gpt-6.1-sol')
  if (sol?.kind !== 'llm') throw new Error('the chat model is not in the catalog')
  expect(sol.efforts.length).toBeGreaterThan(0)
  expect(sol.window).toMatch(/^[1-9][0-9]*$/u)
  for (const entry of catalog) expect(entry.input).toContain('text')
})

it('marks enabled exactly the models the release enables', () => {
  const catalog = officialCatalog(openrouter, model => model.startsWith('anthropic/'))
  expect(
    catalog
      .filter(entry => entry.enabled)
      .map(entry => entry.model)
      .sort(),
  ).toEqual(
    catalog
      .map(entry => entry.model)
      .filter(model => model.startsWith('anthropic/'))
      .sort(),
  )
})

it('lists the chat, the decisions and the live model OpenAI serves itself, each with the facts of its kind', () => {
  const openai = decodeProviderName('openai')
  if (!('ok' in openai)) throw new Error('provider name')
  const catalog = officialCatalog(openai.ok, model => model === 'gpt-live-1.1')
  expect(catalog.map(entry => [entry.kind, entry.model, entry.enabled])).toEqual([
    ['llm', 'gpt-6-luna', false],
    ['decisions', 'gpt-6-luna', false],
    ['live', 'gpt-live-1.1', true],
  ])
  expect(catalog[1]).toMatchObject({ kind: 'decisions', maxQuestions: '400' })
  expect(catalog[2]).toEqual({
    kind: 'live',
    model: 'gpt-live-1.1',
    title: 'gpt-live-1.1',
    input: ['voice', 'text'],
    output: ['voice', 'text'],
    enabled: true,
  })
})

it('a provider with no official profile has an empty catalog', () => {
  const other = decodeProviderName('elsewhere')
  if (!('ok' in other)) throw new Error('provider name')
  expect(officialCatalog(other.ok, () => true)).toEqual([])
})
