import { readFileSync } from 'node:fs'
import { officialProfiles } from '@omne-harness/model-host-local'
import { describe, expect, it } from 'vitest'
import {
  assertSuppliersHeld,
  releaseProvider,
  releaseProviders,
} from '../../src/assets/model-providers.ts'

// The release default, written out here, not derived: of each tier of each publisher, the newest
// generation of its chat models (2026-12-04).
const ENABLED = [
  'anthropic/claude-fable-5.2',
  'anthropic/claude-opus-5.5',
  'anthropic/claude-sonnet-5.5',
  'anthropic/claude-haiku-5.5',
  'openai/gpt-6.2-astra',
  'openai/gpt-6-astra-pro',
  'openai/gpt-6.2-sol',
  'openai/gpt-6-sol-pro',
  'openai/gpt-6.1-terra',
  'openai/gpt-5.6-terra-pro',
  'openai/gpt-6-luna',
  'openai/gpt-6-luna-pro',
  'qwen/qwen3.8-omni-flash',
  'moonshotai/kimi-k3.1-pro',
  'moonshotai/kimi-k3',
  'moonshotai/kimi-k2.7-code',
  'deepseek/deepseek-v4.1-flash',
  'deepseek/deepseek-v4.1-flash-1017',
  'deepseek/deepseek-v4-pro',
  'deepseek/deepseek-v4-pro-0813',
  'z-ai/glm-5.3',
  'z-ai/glm-5.3-flash',
  'z-ai/glm-5.3-flashx',
  'z-ai/glm-5.3-flashx-legal',
  'z-ai/glm-5.3-prime',
  'minimax/minimax-m4',
  'google/gemini-4-argon',
  'google/gemini-4-carbon',
  'google/gemini-4-hydrogen',
  'google/gemini-4-neon',
  'x-ai/grok-4.7',
]

const DECISIONS = ['openai/gpt-6-luna-decisions', 'typesafe/jev-1.13', 'typesafe/jev-1.14']

// One generation model of each kind, the ByteDance Seed ones the owner named (2026-12-05).
const GENERATION = [
  'bytedance-seed/seedream-5-5',
  'bytedance/seedance-2.5',
  'bytedance-seed/seed-tts-3-0',
  'bytedance-seed/seed-audio-1-5',
]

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

  it('lists the chat and the decisions gpt-6-luna and the live gpt-live-1.1 OpenAI serves itself as rows of their own, all off by default (C3)', () => {
    const models = releaseProvider('openai')?.body.models ?? []
    expect(models.map(entry => [entry.kind, entry.model, entry.enabled])).toEqual([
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

  it('enables by default exactly the chat models of the release default, every decisions model and one generation model of each kind', () => {
    const enabled = releaseProvider('openrouter')
      ?.body.models.filter(entry => entry.enabled)
      .map(entry => entry.model)
    expect([...(enabled ?? [])].sort()).toEqual([...ENABLED, ...DECISIONS, ...GENERATION].sort())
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
