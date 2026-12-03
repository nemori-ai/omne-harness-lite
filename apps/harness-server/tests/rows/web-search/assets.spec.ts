import { describe, expect, it } from 'vitest'
import { readBodyText } from '@omne-harness/assets'
import { parseSecretText } from '@omne-harness/settings'
import { createSecretVault } from '@omne-harness/settings-local/secrets'
import { realpathSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  webSearchBodyContract,
  webSearchConfigurationSchema,
  releaseSearchConfigurations,
} from '../../../src/rows/web-search/category.ts'
import { searchCredentialKey } from '../../../src/rows/web-search/credentials.ts'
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
    ])
  })
  it('never reuses a credential at another address', () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'web-search-credentials-')))
    try {
      const opened = createSecretVault({ path: join(base, 'vault') })
      if (opened.kind !== 'open') throw new Error('vault did not open')
      const key = holdingKey(
        { layer: 'official' },
        { providerId: 'test', definitionId: 'test' },
        'apiKey',
      )
      const text = parseSecretText('test-secret-marker')
      if (!text.ok) throw new Error('secret invalid')
      const a = searchCredentialKey(key, 'https://a.example/search', 'holding-a')
      const b = searchCredentialKey(key, 'https://b.example/search', 'holding-a')
      expect(a).not.toEqual(b)
      expect(opened.vault.bind(a, text.value, null)).toBe('written')
      expect(opened.vault.use(b)).toBe('missing')
      expect(
        opened.vault.use(
          searchCredentialKey(key, 'https://a.example/search', 'replacement-holding'),
        ),
      ).toBe('missing')
      opened.vault.close()
    } finally {
      rmSync(base, { recursive: true, force: true })
    }
  })
})
