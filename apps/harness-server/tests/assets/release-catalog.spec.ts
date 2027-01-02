import { readFileSync } from 'node:fs'
import { officialProfiles } from '@omne-harness/model-host-local'
import { describe, expect, it } from 'vitest'
import {
  assertSuppliersHeld,
  releaseProvider,
  releaseProviders,
} from '../../src/assets/model-providers.ts'
import { RELEASE_ENABLED_MODELS } from '../../src/assets/release-models.ts'

// The release default, written out here, not derived: of each tier of each publisher, the newest
// generation of its chat models, except the pro and prime tiers.
const ENABLED = [
  'anthropic/claude-fable-5.2',
  'anthropic/claude-opus-5.6',
  'anthropic/claude-sonnet-5.6',
  'anthropic/claude-haiku-5.5',
  'openai/gpt-6.3-astra',
  'openai/gpt-6.2-sol',
  'openai/gpt-6.1-terra',
  'openai/gpt-6-luna',
  'qwen/qwen3.8-omni-flash',
  'qwen/qwen4-max',
  'qwen/qwen4-35b-a3b',
  'moonshotai/kimi-k3',
  'moonshotai/kimi-k3.2-flash',
  'deepseek/deepseek-v4.1-flash',
  'deepseek/deepseek-v4.1-flash-1017',
  'deepseek/deepseek-v4.1-flash-1214',
  'z-ai/glm-5.4',
  'z-ai/glm-5.3-flash',
  'z-ai/glm-5.3-flashx',
  'z-ai/glm-5.3-flashx-legal',
  'minimax/minimax-m4',
  'xiaomi/mimo-v2.6-flash',
  'xiaomi/mimo-v2.6-flash-mopd',
  'google/gemini-4-argon',
  'google/gemini-4-carbon',
  'google/gemini-helium',
  'google/gemini-4-neon',
  'x-ai/grok-4.7',
]

const DECISIONS = [
  'openai/gpt-6-luna-decisions',
  'typesafe/jev-1.13',
  'typesafe/jev-1.14',
  'typesafe/jev-1.16',
]

// One generation model of each kind: the ByteDance Seed ones the owner named (2026-12-05), and the one
// the voice converter of the release asks; beside them those the owner named on 2026-12-24 and 2026-12-25.
const GENERATION = [
  'bytedance-seed/seedream-5-5',
  'meta/muse-image-2',
  'openai/gpt-image-2.6-flare',
  'bytedance/seedance-2.5',
  'bytedance/seedance-2.6',
  'bytedance/seedance-2.6-flash',
  'meta/muse-video-2',
  'alibaba/happywan',
  'bytedance-seed/seed-tts-3-0',
  'bytedance-seed/seed-audio-1-5',
  'google/lyria-4',
  'qwen/qwen3-asr-0.6b',
]
// Those of them that only fal.ai serves: on from the start, and usable once the tenant gives its key.
const FROM_FAL = [
  'alibaba/happy-wan/reference-to-video',
  'alibaba/happy-wan/edit-video',
  'alibaba/happy-wan/extend-video',
  'kling/v4.5-preview/text-to-video',
  'kling/v4.5-preview/image-to-video',
]
// One that embeds and one that reranks, through the provider a tenant has a key of; those Jina serves are off.
const READING = ['google/gemini-embedding-2', 'mongodb/rerank-3']

const INPUT = {
  retryPolicy: { owner: 'test', name: 'retry', revision: '1', digest: '0'.repeat(64) },
  compactionTriggerPercent: '80',
}

describe('the release provider carries its model catalog (C1, C4)', () => {
  it('lists every official profile of OpenRouter once, with its facts', () => {
    const provider = releaseProvider('openrouter')
    const definitions = officialProfiles(INPUT).filter(
      definition => definition.suppliers[0].provider === 'openrouter',
    )
    const routes = definitions.map(definition => definition.suppliers[0].model)
    expect(provider?.body.models.map(entry => entry.model).sort()).toEqual([...routes].sort())
    const models = provider?.body.models ?? []
    expect(models.filter(entry => entry.kind === 'llm')).toHaveLength(
      definitions.filter(definition => definition.kind === 'llm').length,
    )
    expect(
      models
        .filter(entry => entry.kind === 'decisions')
        .map(entry => entry.model)
        .sort(),
    ).toEqual([...DECISIONS].sort())
  })

  it('lists the chat gpt-6.3-astra and gpt-6-luna, the decisions gpt-6-luna and the live gpt-live-1.1 OpenAI serves itself as rows of their own, all off by default (C3)', () => {
    const models = releaseProvider('openai')?.body.models ?? []
    expect(models.map(entry => [entry.kind, entry.model, entry.enabled])).toEqual([
      ['llm', 'gpt-6.3-astra', false],
      ['llm', 'gpt-6-luna', false],
      ['decisions', 'gpt-6-luna', false],
      ['live', 'gpt-live-1.1', false],
    ])
  })

  it('lists no kind and title twice in the catalog of any provider of the release (MD-52)', () => {
    for (const provider of releaseProviders()) {
      const rows = provider.body.models.map(entry => `${entry.kind} ${entry.title}`)
      expect(new Set(rows).size, provider.body.name).toBe(rows.length)
    }
  })

  it('holds no two official profiles with the same provider, kind and model (MD-52)', () => {
    const triples = officialProfiles(INPUT).map(definition => {
      const [supplier] = definition.suppliers
      return `${supplier.provider} ${definition.kind} ${supplier.model}`
    })
    expect(new Set(triples).size).toBe(triples.length)
    expect(triples).toContain('openai llm gpt-6-luna')
    expect(triples).toContain('openai decisions gpt-6-luna')
  })

  it('enables by default exactly the chat models of the release default, every decisions model, the named generation models and one of each kind that reads', () => {
    const enabled = (provider: string) =>
      releaseProvider(provider)
        ?.body.models.filter(entry => entry.enabled)
        .map(entry => entry.model)
        .sort()
    expect(enabled('openrouter')).toEqual(
      [...ENABLED, ...DECISIONS, ...GENERATION, ...READING].sort(),
    )
    expect(enabled('fal')).toEqual([...FROM_FAL].sort())
    expect(enabled('jina')).toEqual([])
    expect(RELEASE_ENABLED_MODELS).toEqual(
      new Set([...ENABLED, ...DECISIONS, ...GENERATION, ...FROM_FAL, ...READING]),
    )
  })

  it('enables the initial model of every agent definition the release configures (I-7)', () => {
    const config = readFileSync(
      new URL('../../config/serve.distribution.json', import.meta.url),
      'utf8',
    )
    const initial = [
      ...config.matchAll(/"initialModelSelection":\s*\{\s*"name":\s*"([^"]+)"/gu),
    ].map(match => match[1])
    expect(initial.length).toBeGreaterThan(0)
    for (const route of initial) expect(ENABLED).toContain(route)
  })

  it('does not start when an official profile goes through a provider the release does not hold', () => {
    const names = releaseProviders().map(provider => provider.body.name)
    expect(() => assertSuppliersHeld(names, ['openrouter'])).not.toThrow()
    expect(() => assertSuppliersHeld(names, ['openrouter', 'elsewhere'])).toThrow(/elsewhere/u)
  })
})
