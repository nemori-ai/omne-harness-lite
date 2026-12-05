import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { LoopAsks } from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { modelProfilesKey } from '@omne-harness/model-cordis-contract/cordis'
import { agentDefinitionCatalogKey } from '../../../src/rows/agent-adoptions/definition-catalog.ts'
import { loopFactsFor, loopFactsOf } from '../../../src/rows/agent-adoptions/loop-facts.ts'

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
    visibleTo: async (...asked: unknown[]) => {
      reads.push(['visibleTo', ...asked])
      const names = 'visible' in options ? options.visible : ['helper', 'coder']
      return names?.map(name => ({ name, type: 'master', summary: name }))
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
  definitions: ['helper', 'ghost'],
  modelKinds: ['llm', 'generation', 'decisions'],
}

describe('what the moment gives of what a loop asks (AG-53)', () => {
  it('gives, of what is asked, the definitions the tenant sees and the kinds it has a model it can choose of', async () => {
    const { ctx, reads } = world()
    expect(await loopFactsOf(ctx, ASKER, EVERYTHING)).toEqual({
      definitions: { kind: 'listed', names: ['helper'] },
      modelKinds: { kind: 'listed', kinds: ['llm'] },
    })
    expect(reads[0]).toEqual(['visibleTo', TENANT, undefined])
    expect(reads.slice(1)).toMatchObject(
      ['llm', 'generation', 'decisions'].map(kind => [
        'list',
        { principal: 'alice', tenant: TENANT, selected: null, required: { kind } },
      ]),
    )
  })

  it('reads nothing for what is not asked', async () => {
    const { ctx, reads } = world()
    expect(await loopFactsOf(ctx, ASKER, { definitions: [], modelKinds: [] })).toEqual({
      definitions: { kind: 'listed', names: [] },
      modelKinds: { kind: 'listed', kinds: [] },
    })
    expect(reads).toEqual([])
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
    const given = await loopFactsFor(ctx)(ASKER)({ definitions: ['coder'], modelKinds: [] })
    expect(given?.definitions).toEqual({ kind: 'listed', names: ['coder'] })
    expect(reads).toEqual([['visibleTo', TENANT, undefined]])
  })
})
