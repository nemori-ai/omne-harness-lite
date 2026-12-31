import {
  decodeProviderName,
  type ModelProfileDefinition,
  type ProviderName,
} from '@omne-harness/model-contract'
import type { CatalogModel } from '@omne-harness/model-contract/provider-asset'
import { ANTHROPIC_RECORDS } from '@omne-harness/pi-ai-anthropic'
import { DEEPSEEK_RECORDS } from '@omne-harness/pi-ai-deepseek'
import { GLM_RECORDS } from '@omne-harness/pi-ai-glm'
import {
  GOOGLE_RECORDS,
  GOOGLE_SPEECH_RECORDS,
  GOOGLE_VIDEO_RECORDS,
} from '@omne-harness/pi-ai-google'
import { JEV_RECORDS } from '@omne-harness/pi-ai-jev'
import { KIMI_RECORDS } from '@omne-harness/pi-ai-kimi'
import { MINIMAX_RECORDS } from '@omne-harness/pi-ai-minimax'
import { XIAOMI_RECORDS } from '@omne-harness/pi-ai-xiaomi'
import {
  OPENAI_DECISIONS_RECORDS,
  OPENAI_DIRECT_DECISIONS_RECORDS,
  OPENAI_IMAGES_RECORDS,
  OPENAI_LIVE_RECORDS,
  OPENAI_RECORDS,
} from '@omne-harness/pi-ai-openai'
import { QWEN_RECORDS } from '@omne-harness/pi-ai-qwen'
import { XAI_RECORDS } from '@omne-harness/pi-ai-xai'
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { officialCatalog } from '../src/official-catalog.ts'
import { officialProfiles } from '../src/official-profiles.ts'

function provider(name: string): ProviderName {
  const decoded = decodeProviderName(name)
  if (!('ok' in decoded)) throw new Error('provider name')
  return decoded.ok
}

const openrouter = provider('openrouter')
const retryPolicy = { owner: 'tests', name: 'retry', revision: '1', digest: '0'.repeat(64) }
const PROFILES = officialProfiles({ retryPolicy, compactionTriggerPercent: '80' })

const RECORDS: readonly Readonly<{ status: string; route: { provider: string; model: string } }>[] =
  [
    ...OPENAI_RECORDS,
    ...ANTHROPIC_RECORDS,
    ...QWEN_RECORDS,
    ...KIMI_RECORDS,
    ...DEEPSEEK_RECORDS,
    ...GLM_RECORDS,
    ...MINIMAX_RECORDS,
    ...XIAOMI_RECORDS,
    ...GOOGLE_RECORDS,
    ...GOOGLE_SPEECH_RECORDS,
    ...GOOGLE_VIDEO_RECORDS,
    ...XAI_RECORDS,
    ...OPENAI_DECISIONS_RECORDS,
    ...OPENAI_DIRECT_DECISIONS_RECORDS,
    ...JEV_RECORDS,
    ...OPENAI_LIVE_RECORDS,
    ...OPENAI_IMAGES_RECORDS,
  ]

/** What the catalog says of one profile: its name, what it takes and gives, and the facts of its kind. */
function entryOf(definition: ModelProfileDefinition, enabled: boolean): CatalogModel {
  const { model } = definition.suppliers[0]
  const common = {
    model,
    title: model,
    input: definition.input,
    output: 'output' in definition ? definition.output : [],
    enabled,
  }
  switch (definition.kind) {
    case 'llm':
      return {
        ...common,
        kind: 'llm',
        window: definition.context.window.provided,
        efforts: definition.reasoningEfforts ?? [],
      }
    case 'decisions':
      return {
        ...common,
        kind: 'decisions',
        ...(definition.maxQuestions === null ? {} : { maxQuestions: definition.maxQuestions }),
      }
    case 'live':
      return {
        ...common,
        kind: 'live',
        ...(definition.maxSessionSeconds === null
          ? {}
          : { maxSessionSeconds: definition.maxSessionSeconds }),
      }
    case 'generation':
      return { ...common, kind: 'generation', maxProducts: definition.maxProducts }
    case 'embedding': {
      const { kind, dimensions, maxItems } = definition
      return { ...common, kind, dimensions, maxItems }
    }
    case 'rerank':
      return { ...common, kind: 'rerank', maxDocuments: definition.maxDocuments }
  }
}

function profilesOf(name: ProviderName): readonly ModelProfileDefinition[] {
  return PROFILES.filter(profile => profile.suppliers[0].provider === name)
}

it('lists one catalog model per official profile of the provider, by the name the provider gives it', () => {
  const catalog = officialCatalog(openrouter, () => false)
  const models = catalog.map(entry => entry.model)
  const profiles = profilesOf(openrouter)
  expect(models.toSorted()).toEqual(profiles.map(profile => profile.suppliers[0].model).toSorted())
  expect(new Set(models).size).toBe(models.length)
  expect(catalog.filter(entry => entry.kind === 'llm')).toHaveLength(
    profiles.filter(profile => profile.kind === 'llm').length,
  )
  for (const kind of ['generation', 'decisions'] as const)
    expect(catalog.filter(entry => entry.kind === kind)).toEqual(
      profiles.filter(profile => profile.kind === kind).map(profile => entryOf(profile, false)),
    )
  for (const record of RECORDS)
    if (record.status === 'current' && record.route.provider === 'openrouter')
      expect(models).toContain(record.route.model)
  expect(catalog.every(entry => entry.title === entry.model)).toBe(true)
})

it('takes the modalities, the window and the reasoning efforts from the profile', () => {
  const catalog = officialCatalog(openrouter, () => false)
  expect(catalog).toEqual(profilesOf(openrouter).map(profile => entryOf(profile, false)))
  for (const entry of catalog) {
    expect(entry.input).toContain('text')
    if (entry.kind === 'llm') expect(entry.window).toMatch(/^[1-9][0-9]*$/u)
  }
})

it('offers of every model exactly the efforts its supplier lists', () => {
  const listed = JSON.parse(
    readFileSync(new URL('./fixtures/listed-efforts.json', import.meta.url), 'utf8'),
  ) as {
    models: Readonly<Record<string, readonly string[] | null>>
    /** What requests found of the models whose supplier lists none. */
    unlisted: Readonly<Record<string, readonly string[]>>
  }
  const offered = officialCatalog(openrouter, () => false).flatMap(entry =>
    entry.kind === 'llm' ? [[entry.model, entry.efforts] as const] : [],
  )
  expect(Object.fromEntries(offered)).toEqual(
    Object.fromEntries(
      Object.entries(listed.models).map(([model, efforts]) => [
        model,
        efforts ?? listed.unlisted[model],
      ]),
    ),
  )
  const direct = officialCatalog(provider('openai'), () => false).filter(
    entry => entry.kind === 'llm',
  )
  expect(direct.length).toBeGreaterThan(0)
  for (const entry of direct) expect(entry.efforts).toEqual(listed.models[`openai/${entry.model}`])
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
  const openai = provider('openai')
  const live = new Set(
    profilesOf(openai).flatMap(profile =>
      profile.kind === 'live' ? [profile.suppliers[0].model] : [],
    ),
  )
  const catalog = officialCatalog(openai, model => live.has(model))
  expect(catalog).toEqual(
    profilesOf(openai).map(profile => entryOf(profile, live.has(profile.suppliers[0].model))),
  )
})

it('lists the models of Jina, each of the two kinds with its limits', () => {
  const catalog = officialCatalog(provider('jina'), () => false)
  expect(new Set(catalog.map(each => each.kind))).toEqual(new Set(['embedding', 'rerank']))
  for (const each of catalog) expect(each.output).toEqual([])
})

it('a provider with no official profile has an empty catalog', () => {
  expect(officialCatalog(provider('elsewhere'), () => true)).toEqual([])
})
