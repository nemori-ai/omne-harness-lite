import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { LoopAsks } from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { modelProfilesKey } from '@omne-harness/model-cordis-contract/cordis'
import type { CurrentHeldTool } from '../../../src/rows/tool-host/held-current.ts'
import { agentDefinitionCatalogKey } from '../../../src/rows/agent-adoptions/definition-catalog.ts'
import {
  loopFactsFor,
  loopFactsOf,
  toolsFound,
} from '../../../src/rows/agent-adoptions/loop-facts.ts'

const TENANT = 'tenant-a' as unknown as TenantId
const ASKER = { principal: 'alice', tenant: TENANT }
const choice = (selectable: boolean) => ({ kind: 'resolved', selectable })
const CHOICES: Record<string, unknown[]> = {
  llm: [choice(false), choice(true)],
  generation: [choice(false)],
  decisions: [{ kind: 'absent', reason: 'excluded' }],
}

type World = Readonly<{
  catalog?: boolean
  visible?: readonly string[] | undefined
  profiles?: boolean
  list?: 'fails' | 'throws'
}>

/** The two owners a loop's facts are read from, as one tenant sees them; every read is kept. */
function world(options: World = {}) {
  const reads: unknown[] = []
  const catalog = {
    listingOf: async (...asked: unknown[]) => {
      reads.push(['listingOf', ...asked])
      const names = 'visible' in options ? options.visible : ['helper', 'coder']
      const name = asked[1] as string
      if (names === undefined) return undefined
      return names.includes(name) ? { name, type: 'master', summary: name } : null
    },
  }
  const profiles = {
    list: async (input: { required: { kind: string } }) => {
      reads.push(['list', input])
      if (options.list === 'throws') throw new Error('the profiles broke')
      if (options.list === 'fails') return { failure: { kind: 'unavailable' } }
      return { ok: { choices: CHOICES[input.required.kind] ?? [], selected: null } }
    },
  }
  const services: Record<string, unknown> = {
    [agentDefinitionCatalogKey]: options.catalog === false ? undefined : catalog,
    [modelProfilesKey]: options.profiles === false ? undefined : profiles,
  }
  const ctx = { get: (key: string) => services[key] } as unknown as Context
  return { ctx, reads }
}

const EVERYTHING: LoopAsks = {
  tools: [],
  definitions: ['helper', 'ghost'],
  modelKinds: ['llm', 'generation', 'decisions'],
  workflows: [],
}

describe('what the moment gives of what a loop asks (AG-53)', () => {
  it('gives, of what is asked, the definitions the tenant sees and the kinds it has a model it can choose of', async () => {
    const { ctx, reads } = world()
    expect(await loopFactsOf(ctx, ASKER, EVERYTHING)).toEqual({
      found: [],
      definitions: { kind: 'listed', names: ['helper'] },
      modelKinds: { kind: 'listed', kinds: ['llm'] },
      workflows: { kind: 'listed', names: [] },
    })
    expect(reads.slice(0, 2)).toEqual([
      ['listingOf', TENANT, 'helper', undefined],
      ['listingOf', TENANT, 'ghost', undefined],
    ])
    expect(reads.slice(2)).toMatchObject(
      ['llm', 'generation', 'decisions'].map(kind => [
        'list',
        { principal: 'alice', tenant: TENANT, selected: null, required: { kind } },
      ]),
    )
  })

  it('reads nothing for what is not asked', async () => {
    const { ctx, reads } = world()
    const nothing = { tools: [], definitions: [], modelKinds: [], workflows: [] }
    expect(await loopFactsOf(ctx, ASKER, nothing)).toEqual({
      found: [],
      definitions: { kind: 'listed', names: [] },
      modelKinds: { kind: 'listed', kinds: [] },
      workflows: { kind: 'listed', names: [] },
    })
    expect(reads).toEqual([])
  })

  it('cannot be read while the workflow definitions a loop names cannot: the assets of the tenant are not there', async () => {
    const asks = { tools: [], definitions: [], modelKinds: [], workflows: ['triage'] }
    expect(await loopFactsOf(world().ctx, ASKER, asks)).toBeUndefined()
  })

  it.each([
    ['the catalogue is not there', { catalog: false }],
    ['the catalogue cannot list the tenant', { visible: undefined }],
    ['the model profiles are not there', { profiles: false }],
    ['the profiles answer a failure', { list: 'fails' }],
    ['the profiles throw', { list: 'throws' }],
  ] as const)('cannot be read while %s: no fit is judged on it', async (_case, options) => {
    expect(await loopFactsOf(world(options).ctx, ASKER, EVERYTHING)).toBeUndefined()
  })

  it('for an access that is not a session’s work, reads the definitions without a turn', async () => {
    const { ctx, reads } = world()
    const asks = { tools: [], definitions: ['coder'], modelKinds: [], workflows: [] }
    const given = await loopFactsFor(ctx)(ASKER)(asks)
    expect(given?.definitions).toEqual({ kind: 'listed', names: ['coder'] })
    expect(reads).toEqual([['listingOf', TENANT, 'coder', undefined]])
  })
})

describe('the tools an agent finds of those a loop names (AG-57)', () => {
  const release = (kind: 'trusted' | 'untrusted') =>
    ({ kind, manifest: { entries: [{ asset: { name: 'Files' } }] } }) as never
  const found = (asked: readonly string[], more: Partial<Parameters<typeof toolsFound>[0]> = {}) =>
    toolsFound(
      {
        release: () => release('trusted'),
        sourced: { entry: (_at, name) => (name === 'mcp_shop' ? ({} as never) : undefined) },
        held: async name =>
          (name === 'stock' ? { kind: 'held' } : { kind: 'none' }) as CurrentHeldTool,
        ...more,
      },
      ASKER,
      asked,
    )

  it('are those of the release, those a source lists and those the tenant holds; no other', async () => {
    expect(await found(['Files', 'mcp_shop', 'stock', 'ghost'])).toEqual([
      'Files',
      'mcp_shop',
      'stock',
    ])
  })

  it('cannot be told while the release or what the tenant holds cannot be read; one that is known asks no further', async () => {
    const away = async () => ({ kind: 'unavailable', diagnostic: 'away' }) as const
    expect(await found(['ghost'], { held: away })).toBeUndefined()
    expect(await found(['Files', 'mcp_shop'], { held: away })).toEqual(['Files', 'mcp_shop'])
    expect(await found(['Files'], { release: () => release('untrusted') })).toBeUndefined()
  })
})
