import { describe, expect, it } from 'vitest'
import { readBodyText } from '@omne-harness/assets'
import { parseSecretText, type SettingView } from '@omne-harness/settings'
import { UNPROTECTED, createSecretVault } from '@omne-harness/settings-local/secrets'
import { realpathSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  webSearchBodyContract,
  webSearchConfigurationSchema,
  releaseSearchConfigurations,
  parseWebSearchConfiguration,
  webSearchSettings,
} from '../../../src/rows/web-search/category.ts'
import { boundCustody, heldKey } from '../../../src/rows/settings/bound-keys.ts'
import { SEARCH_KEYS, searchCredentialKey } from '../../../src/rows/web-search/credentials.ts'
import { holdingKey } from '../../../src/assets/official-holdings.ts'

const config = {
  engine: 'searxng',
  protocolVersion: 1,
  target: 'https://search.example/search',
  options: { language: 'zh-CN' },
  credentials: [],
}
describe('search configuration assets', () => {
  it('refuses unchecked bodies and credential-bearing URLs; official settings are separate holdings', () => {
    expect(
      webSearchConfigurationSchema.safeParse({
        ...config,
        target: 'https://search.example/search?key=fixture',
      }).success,
    ).toBe(false)
    const contract = webSearchBodyContract()
    expect(contract.judge(config).ok).toBe(false)
    const bad = readBodyText(
      JSON.stringify({ ...config, target: 'https://secret@example.com/search' }),
      {
        maxBytes: 4096,
        maxDepth: 8,
        maxItems: 64,
        maxMembers: 32,
        maxStringLength: 1024,
        maxNumberLength: 20,
      },
    )
    if (bad.kind !== 'ok') throw new Error('test body')
    expect(contract.judge(bad.value).ok).toBe(false)
    const invalid = readBodyText(JSON.stringify({ ...config, target: 'not a URL' }), {
      maxBytes: 4096,
      maxDepth: 8,
      maxItems: 64,
      maxMembers: 32,
      maxStringLength: 1024,
      maxNumberLength: 20,
    })
    if (invalid.kind !== 'ok') throw new Error('invalid test body')
    expect(contract.judge(invalid.value).ok).toBe(false)
    const held = releaseSearchConfigurations()
    expect(held.map(item => item.holding.ref.holding.providerId)).toEqual([
      'official/web-search/Exa',
      'official/web-search/SearXNG',
      'official/web-search/Jina',
      'official/web-search/DeepSeek',
      'official/web-search/Kimi-Basic',
      'official/web-search/Kimi-Pro',
    ])
  })
  it('publishes native options and keeps Kimi modes in independent target-bound holdings', () => {
    const released = releaseSearchConfigurations().map(item => {
      const config = parseWebSearchConfiguration(item.body)
      if (!config.success) throw new Error('invalid official configuration')
      const settings = webSearchSettings(
        config.data,
        item.name,
        item.holding.ref.holding.providerId,
      )
      const options = settings.items.find(value => value.id === 'options')
      if (!['Exa', 'SearXNG'].includes(item.name))
        expect(options?.valueSchema, item.name).toMatchObject({
          type: 'object',
          properties: expect.any(Object),
        })
      return { name: item.name, ...config.data }
    })
    expect(released[0]?.name).toBe('Exa')
    for (const name of ['Jina', 'DeepSeek', 'Kimi-Basic', 'Kimi-Pro']) {
      expect(released.find(item => item.name === name)?.credentials).toEqual([
        { item: 'apiKey', header: 'authorization', scheme: 'bearer' },
      ])
    }
    expect(released.find(item => item.name === 'Kimi-Basic')).toMatchObject({
      target: 'https://api.moonshot.ai/v1/tools/search',
      engine: 'kimi-basic',
      options: {},
    })
    expect(released.find(item => item.name === 'Kimi-Pro')).toMatchObject({
      target: 'https://api.moonshot.ai/v1/tools/search_pro',
      engine: 'kimi-pro',
      options: {},
    })
    expect(
      webSearchConfigurationSchema.safeParse({
        ...config,
        credentials: [{ item: 'apiKey', header: 'authorization', scheme: 'arbitrary' }],
      }).success,
    ).toBe(false)
  })
  it('refuses bearer on a non-authorization header', () => {
    expect(
      webSearchConfigurationSchema.safeParse({
        ...config,
        credentials: [{ item: 'apiKey', header: 'x-api-key', scheme: 'bearer' }],
      }).success,
    ).toBe(false)
  })
  it('gives no page of a site to anyone until the person turns it on, and offers that only where the service reads pages', () => {
    const items = (more: object) =>
      webSearchSettings(webSearchConfigurationSchema.parse({ ...config, ...more }), 'Test', 'test')
        .items
    const reads = items({ readingTarget: 'https://reader.example/' })
    expect(reads.find(({ id }) => id === 'readWithheldPages')).toMatchObject({
      default: { kind: 'value', value: false },
    })
    expect(reads.find(({ id }) => id === 'readingTarget')).toMatchObject({
      default: { kind: 'value', value: 'https://reader.example/' },
      category: 'binding',
    })
    expect(items({}).map(({ id }) => id)).not.toContain('readWithheldPages')
    expect(
      webSearchConfigurationSchema.safeParse({ ...config, readWithheldPages: true }).success,
    ).toBe(false)
  })
  it('a key goes only to the addresses it was given for, the one that reads pages among them', () => {
    const key = holdingKey(
      { layer: 'official' },
      { providerId: 'test', definitionId: 'test' },
      'apiKey',
    )
    const target = 'https://a.example/search'
    const at = (readingTarget?: string) =>
      JSON.stringify(searchCredentialKey(key, { target, readingTarget }, 'holding-a'))
    const kept = new Set([at(), at('https://r.example/'), at('https://other.example/')])
    expect(kept.size).toBe(3)
  })
  it('keeps the keys people have stored: what they are found by did not change', () => {
    const key = { scope: { layer: 'official' }, target: { key: '["p","d","apiKey"]' } } as never
    const at = (addresses: Parameters<typeof searchCredentialKey>[1]): unknown =>
      JSON.parse(searchCredentialKey(key, addresses, 'h').target.key)
    expect(at({ target: 'https://api.exa.ai/search' })).toEqual([
      '["p","d","apiKey"]',
      'web-search-target',
      'h',
      'b139b9bf8f07e4f64c9251c5729994d9fcde2be69a42efd1fdfb113f827e292c',
    ])
    expect(at({ target: 'https://S.jina.ai', readingTarget: 'https://r.jina.ai/' })).toEqual([
      '["p","d","apiKey"]',
      'web-search-target',
      'h',
      '2272a0dc429eee265e8952430b19701df34aff61b707b10cacbf2e957a2a0f85',
    ])
  })
  it('never reuses a credential at another address', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'web-search-credentials-')))
    try {
      const opened = createSecretVault({ keys: UNPROTECTED, path: join(base, 'vault') })
      if (opened.kind !== 'open') throw new Error('vault did not open')
      const key = holdingKey(
        { layer: 'official' },
        { providerId: 'test', definitionId: 'test' },
        'apiKey',
      )
      const text = parseSecretText('test-secret-marker')
      if (!text.ok) throw new Error('secret invalid')
      const a = searchCredentialKey(key, { target: 'https://a.example/search' }, 'holding-a')
      const b = searchCredentialKey(key, { target: 'https://b.example/search' }, 'holding-a')
      expect(a).not.toEqual(b)
      const holding = {
        asset: { category: 'web-search', name: 'Test' },
        holding: { providerId: 'test', definitionId: 'test' },
      }
      const targets = (target?: string, ref = holding) => {
        const views: SettingView[] =
          target === undefined
            ? []
            : [
                {
                  owner: { kind: 'asset', ...holding.asset },
                  item: 'target',
                  revision: '1',
                  declaration: {
                    title: 'Receiver',
                    purpose: 'Search destination',
                    appliesAt: 'next read',
                    clearEffect: 'restore default',
                    group: { id: 'search', title: 'Search', description: 'Search settings' },
                  },
                  kind: 'ordinary',
                  valueSchema: { type: 'string' },
                  default: { kind: 'unset' },
                  own: { kind: 'unset' },
                  effective: { value: { kind: 'set', value: target }, source: 'tenant' },
                  lockedBy: null,
                  editable: { kind: 'yes' },
                },
              ]
        const bindingOf = (category: string) =>
          category === 'web-search' ? SEARCH_KEYS : undefined
        return boundCustody(opened.vault, bindingOf, views, [{ ref, holdingRef: 'holding-a' }])
      }
      const managerA = targets('https://a.example/search'),
        managerB = targets('https://b.example/search')
      expect(managerA.bind(key, text.value, null)).toBe('written')
      expect(opened.vault.use(key)).toBe('missing')
      expect(opened.vault.use(a)).toMatchObject({ kind: 'secret' })
      for (const identity of [
        { ...holding.holding, providerId: 'another-provider' },
        { ...holding.holding, definitionId: 'another-definition' },
      ]) {
        const other = holdingKey(key.scope, identity, 'apiKey')
        expect(managerA.bind(other, text.value, null)).toBe('written')
        expect(opened.vault.use(other)).toMatchObject({ kind: 'secret' })
        expect(
          opened.vault.use(
            searchCredentialKey(other, { target: 'https://a.example/search' }, 'holding-a'),
          ),
        ).toBe('missing')
        expect(managerA.unbind(other)).toBe('removed')
      }
      const otherCategory = targets('https://b.example/search', {
        ...holding,
        asset: { ...holding.asset, category: 'model' },
      })
      expect(otherCategory.bind(key, text.value, null)).toBe('written')
      expect(opened.vault.use(heldKey(key, 'holding-a'))).toMatchObject({ kind: 'secret' })
      expect(opened.vault.use(key)).toBe('missing')
      expect(opened.vault.use(b)).toBe('missing')
      expect(otherCategory.unbind(key)).toBe('removed')
      expect(managerA.describe(key)).toEqual(opened.vault.describe(a))
      expect(managerB.describe(key)).toEqual(opened.vault.describe(b))
      for (const incomplete of [targets(), targets('not a URL')]) {
        expect(incomplete.bind(key, text.value, null)).toBe('not-written')
        expect(incomplete.unbind(key)).toBe('not-written')
        expect(incomplete.describe(key)).toBe('unavailable')
      }
      expect(managerA.list(key.scope, null, 3)).toEqual(opened.vault.list(key.scope, null, 3))
      expect(opened.vault.use(b)).toBe('missing')
      expect(
        opened.vault.use(
          searchCredentialKey(key, { target: 'https://a.example/search' }, 'replacement-holding'),
        ),
      ).toBe('missing')
      managerB.unbind(key)
      expect(opened.vault.use(a)).toMatchObject({ kind: 'secret' })
      managerA.unbind(key)
      expect(opened.vault.use(a)).toBe('missing')
      opened.vault.close()
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})
