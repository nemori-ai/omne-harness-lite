import {
  capabilityId,
  type AssetLayerSource,
  type Candidate,
  type LayerInput,
} from '@omne-harness/assets'
import { access, type TenantId } from '@omne-harness/legal-identity'
import { describe, expect, it } from 'vitest'
import type {
  DefinitionAsker,
  DefinitionLookup,
} from '../../../src/rows/agent-adoptions/definition-mappings.ts'
import { HELD_DEFINITION_OWNER } from '../../../src/rows/agent-adoptions/held-definitions.ts'
import type { AssetLayers } from '../../../src/rows/tenant-assets/layers.ts'
import { fixtureTenant } from '../../entry/support.ts'
import {
  adoptionOf,
  bodyOf,
  candidateOf,
  environment,
  officialLayer,
  readingOf,
} from './definitions.ts'
import { releasedDefinitions } from './released.ts'
import { deployed } from './support.ts'

const alpha = fixtureTenant('a')
const beta = fixtureTenant('b')

const CUSTOM = {
  execution: adoptionOf('custom-agent', 'generic'),
  entryContract: adoptionOf('custom-entry', 'chat'),
  modes: { permission: 'auto_permission', environment, collaboration: 'co-work' },
} as const
const CUSTOM_MODEL = { name: 'custom/model' }

const REVIEWER = {
  name: 'reviewer',
  type: 'non-master',
  summary: 'Reviews one file.',
  references: [
    { capability: { category: 'tool', name: 'Files' }, resident: true },
    { capability: { category: 'tool', name: 'wordcount' } },
    { capability: { category: 'skill', name: 'review' }, resident: true },
  ],
  attributes: [],
  instructions: [{ id: 'instructions', text: 'You review code.' }],
  manifest: { entries: [{ path: 'AGENT.md', bytes: 10, digest: 'sha256:file' }] },
}

type Held = Readonly<{
  layer: 'tenant' | 'workspace'
  name: string
  asset: string
  version: string
  body?: object
  disabled?: boolean
  within?: string
}>

type World = Readonly<{
  held?: Readonly<Record<string, readonly Held[]>>
  /** Layers that cannot be read, by tenant label. */
  unread?: Readonly<Record<string, 'tenant' | 'workspace' | 'assets'>>
}>

const labelOf = (tenant: TenantId) => (tenant === alpha ? 'alpha' : 'beta')

function layersOf(world: World, asker: DefinitionAsker): AssetLayers | undefined {
  const label = labelOf(asker.tenant)
  const down = world.unread?.[label]
  if (down === 'assets') return undefined
  const mine = (world.held?.[label] ?? []).filter(
    held => held.layer === 'tenant' || asker.turn !== undefined,
  )
  const candidateOf = (held: Held): Candidate => ({
    asset: held.asset,
    version: held.version,
    disabled: held.disabled === true,
    immutable: false,
    replaceLocked: false,
    ...(held.within === undefined ? {} : { within: held.within }),
  })
  const source = (layer: 'tenant' | 'workspace'): AssetLayerSource => ({
    layer,
    list: async () => ({ layer, state: 'not-applicable' }),
    async candidates(capability): Promise<LayerInput> {
      if (down === layer) return { layer, state: 'unavailable' }
      const candidates = mine
        .filter(held => held.layer === layer && held.name === capability.name)
        .map(candidateOf)
      return { layer, state: 'read', candidates }
    },
  })
  return {
    sources:
      asker.turn === undefined ? [source('tenant')] : [source('tenant'), source('workspace')],
    async body(candidate) {
      const held = mine.find(
        each => each.asset === candidate.asset && each.version === candidate.version,
      )
      return held?.body === undefined ? undefined : bodyOf(held.body)
    },
    readerOf: () => {
      throw new Error('not read')
    },
  }
}

function worldOf(world: World, official: Partial<Parameters<typeof readingOf>[1]> = {}) {
  const asked: DefinitionAsker[] = []
  const reading = readingOf(deployed(), {
    config: { runtime: CUSTOM, initialModelSelection: CUSTOM_MODEL },
    async layers(asker) {
      asked.push(asker)
      return layersOf(world, asker)
    },
    ...official,
  })
  return { reading, asked }
}

const TENANT_HELD: Held = {
  layer: 'tenant',
  name: 'reviewer',
  asset: 'asset-reviewer',
  version: 'sha256:v1',
  body: REVIEWER,
}
const turn = {
  access: access('principal' as never, alpha),
  key: 'run-1',
  selected: { kind: 'none' } as const,
}

const entryOf = (lookup: DefinitionLookup) => {
  if (lookup.kind !== 'found') throw new Error(JSON.stringify(lookup))
  return lookup
}

describe('the definition a tenant holds, read as an entry of the table', () => {
  it('the official definitions, held by a tenant instead, are the same but for whose they are (C6)', async () => {
    const released = await releasedDefinitions()
    const others = [
      { category: 'tool', name: 'Shell' },
      { category: 'skill', name: 'tidy' },
    ]
    for (const { capability, version, body } of released) {
      const { name } = capability
      const held = { layer: 'tenant', name, asset: `asset-${name}`, version } as const
      const layers = async (asker: DefinitionAsker) => {
        const read = layersOf({ held: { alpha: [held] } }, asker)
        return read === undefined ? undefined : { ...read, body: async () => body }
      }
      const config = { runtime: CUSTOM, initialModelSelection: CUSTOM_MODEL }
      const byTenant = readingOf([], { config, layers, others })
      const byDeployment = readingOf([], {
        config,
        official: () => [...released, ...officialLayer([], others)],
        layers: async asker => layersOf({}, asker),
      })
      const whose = async (reading: typeof byTenant) => {
        const { entry, side } = entryOf(await reading.named({ tenant: alpha }, name))
        const { candidate, initialModelSelection, ...rest } = entry
        const { basis: _, ...model } = initialModelSelection ?? { basis: null }
        return { owner: candidate.owner, same: { ...rest, side, model } }
      }
      const [mine, theirs] = [await whose(byTenant), await whose(byDeployment)]
      expect(mine.owner).not.toBe(theirs.owner)
      expect(mine.same, name).toEqual(theirs.same)
    }
  })

  it('answers a definition the deployment brings without reading any other layer', async () => {
    const { reading, asked } = worldOf({ held: { alpha: [{ ...TENANT_HELD, name: 'alpha' }] } })
    const named = entryOf(await reading.named({ tenant: alpha }, 'alpha'))
    expect(named.entry.candidate).toEqual(candidateOf('alpha'))
    const adopted = entryOf(await reading.adopted({ tenant: beta }, named.entry.candidate))
    expect(adopted).toEqual(named)
    expect(asked).toEqual([])
  })

  it('runs a definition the same way whether the deployment brings it or a tenant holds it', async () => {
    const { reading } = worldOf({ held: { alpha: [TENANT_HELD] } })
    const own = entryOf(await reading.named({ tenant: alpha }, 'alpha')).entry
    const held = entryOf(await reading.named({ tenant: alpha }, 'reviewer')).entry
    for (const part of ['execution', 'entryContract', 'modes'] as const)
      expect(held[part]).toEqual(own[part])
  })

  it.each(['official', 'throws'] as const)(
    'knows no definition, held or brought, while the official layer cannot be read (%s)',
    async how => {
      const official = () => {
        if (how === 'throws') throw new Error('the registry is down')
        return 'unavailable' as const
      }
      const { reading } = worldOf({ held: { alpha: [TENANT_HELD] } }, { official })
      for (const name of ['alpha', 'reviewer', 'nobody'])
        expect((await reading.named({ tenant: alpha }, name)).kind).toBe('unavailable')
    },
  )

  it('gives what the definition wrote, and the rest from the defaults of the deployment', async () => {
    const { reading } = worldOf({ held: { alpha: [TENANT_HELD] } })
    const { entry, side } = entryOf(await reading.named({ tenant: alpha }, 'reviewer'))
    expect(entry).toEqual({
      name: 'reviewer',
      candidate: {
        owner: HELD_DEFINITION_OWNER,
        name: 'reviewer',
        revision: 'asset-reviewer',
        digest: 'sha256:v1',
      },
      execution: CUSTOM.execution,
      entryContract: CUSTOM.entryContract,
      modes: CUSTOM.modes,
      initialModelSelection: { ...CUSTOM_MODEL, basis: expect.anything() },
      residentReferences: [
        { category: 'tool', name: 'Files' },
        { category: 'skill', name: 'review' },
      ],
    })
    expect(side.definition.instructions).toEqual([{ id: 'instructions', text: 'You review code.' }])
    expect(side.definition.references).toHaveLength(3)
    expect(side.definition).not.toHaveProperty('manifest')
  })

  it('answers the same entry by the exact candidate, each time it is read', async () => {
    const { reading } = worldOf({ held: { alpha: [TENANT_HELD] } })
    const named = entryOf(await reading.named({ tenant: alpha }, 'reviewer'))
    const first = entryOf(await reading.adopted({ tenant: alpha }, named.entry.candidate))
    const second = entryOf(await reading.adopted({ tenant: alpha }, named.entry.candidate))
    expect(first.entry).toEqual(named.entry)
    expect(second).toEqual(first)
  })

  it('answers another tenant that no definition has the name, by name and by candidate', async () => {
    const { reading } = worldOf({ held: { alpha: [TENANT_HELD] } })
    const { entry } = entryOf(await reading.named({ tenant: alpha }, 'reviewer'))
    expect(await reading.named({ tenant: beta }, 'reviewer')).toEqual({
      kind: 'absent',
      reason: 'no definition is named reviewer',
    })
    expect((await reading.adopted({ tenant: beta }, entry.candidate)).kind).toBe('unavailable')
  })

  it('starts on the model the definition names, before the one of the deployment', async () => {
    const own = { name: 'own/model', reasoningEffort: 'high' }
    const body = { ...REVIEWER, defaultModel: own }
    const { reading } = worldOf({ held: { alpha: [{ ...TENANT_HELD, body }] } })
    const { entry } = entryOf(await reading.named({ tenant: alpha }, 'reviewer'))
    expect(entry.initialModelSelection).toMatchObject({
      ...own,
      basis: { owner: HELD_DEFINITION_OWNER, record: 'reviewer#defaultModel' },
    })
  })

  it('uses a master a tenant holds like any other', async () => {
    const body = { ...REVIEWER, type: 'master' }
    const { reading } = worldOf({ held: { alpha: [{ ...TENANT_HELD, body }] } })
    const { side } = entryOf(await reading.named({ tenant: alpha }, 'reviewer'))
    expect(side.definition.type).toBe('master')
  })

  it.each([
    ['the assets of the tenant', 'assets', 'the assets of the tenant cannot be read'],
    ['the tenant layer', 'tenant', 'the tenant layer cannot be read'],
  ] as const)('answers unavailable, not absent, when %s cannot be read', async (_, down, said) => {
    const { reading } = worldOf({ held: { alpha: [TENANT_HELD] }, unread: { alpha: down } })
    expect(await reading.named({ tenant: alpha }, 'reviewer')).toEqual({
      kind: 'unavailable',
      diagnostic: said,
    })
  })

  it('answers unavailable when the body of the winner cannot be read', async () => {
    const { body: _body, ...bare } = TENANT_HELD
    const { reading } = worldOf({ held: { alpha: [bare] } })
    expect((await reading.named({ tenant: alpha }, 'reviewer')).kind).toBe('unavailable')
  })

  it.each([
    ['a body the definition judge refuses', { ...REVIEWER, summary: '' }, 'its body is refused'],
    [
      'a body over a limit of a declaration, and says which limit',
      { ...REVIEWER, summary: 'a'.repeat(10_001) },
      'its body is refused (over-limit: a text of more than 10000 characters)',
    ],
    [
      'a body that names another definition',
      { ...REVIEWER, name: 'auditor' },
      'its body names auditor',
    ],
  ])('does not use %s', async (_, body, said) => {
    const { reading } = worldOf({ held: { alpha: [{ ...TENANT_HELD, body }] } })
    const lookup = await reading.named({ tenant: alpha }, 'reviewer')
    expect(lookup.kind).toBe('absent')
    expect(JSON.stringify(lookup)).toContain(said)
  })

  it('does not use a disabled holding', async () => {
    const { reading } = worldOf({ held: { alpha: [{ ...TENANT_HELD, disabled: true }] } })
    expect((await reading.named({ tenant: alpha }, 'reviewer')).kind).toBe('absent')
  })

  it('reads a definition of the workspace only in a turn, and by its candidate only in a turn', async () => {
    const inWorkspace: Held = {
      layer: 'workspace',
      name: 'scribe',
      asset: 'workspace/shared/AgentDefinition/scribe',
      version: 'sha256:w1',
      body: { ...REVIEWER, name: 'scribe' },
    }
    const { reading } = worldOf({ held: { alpha: [inWorkspace] } })
    expect((await reading.named({ tenant: alpha }, 'scribe')).kind).toBe('absent')
    const { entry } = entryOf(await reading.named({ tenant: alpha, turn }, 'scribe'))
    expect(entry.candidate).toEqual({
      owner: HELD_DEFINITION_OWNER,
      name: 'scribe',
      revision: 'workspace/shared/AgentDefinition/scribe',
      digest: 'sha256:w1',
    })
    expect(entryOf(await reading.adopted({ tenant: alpha, turn }, entry.candidate)).entry).toEqual(
      entry,
    )
    expect(await reading.adopted({ tenant: alpha }, entry.candidate)).toEqual({
      kind: 'unavailable',
      diagnostic: 'a definition of a workspace is read in the turn that adopted it',
    })
  })

  it('lets the workspace of a turn stand over the holding of the tenant under one name', async () => {
    const local: Held = {
      ...TENANT_HELD,
      layer: 'workspace',
      asset: 'workspace/shared/AgentDefinition/reviewer',
      version: 'sha256:w2',
    }
    const { reading } = worldOf({ held: { alpha: [TENANT_HELD, local] } })
    expect(entryOf(await reading.named({ tenant: alpha }, 'reviewer')).entry.candidate.digest).toBe(
      'sha256:v1',
    )
    expect(
      entryOf(await reading.named({ tenant: alpha, turn }, 'reviewer')).entry.candidate.digest,
    ).toBe('sha256:w2')
  })

  const MASTER = { ...REVIEWER, type: 'master' }
  const carried = (key: string, body: object): Held => ({
    layer: 'workspace',
    name: 'reviewer',
    asset: `workspace/${key}/AgentDefinition/reviewer`,
    version: `sha256:${key}`,
    body,
  })
  const digestNamed = async (held: readonly Held[]) =>
    entryOf(
      await worldOf({ held: { alpha: held } }).reading.named({ tenant: alpha, turn }, 'reviewer'),
    ).entry.candidate.digest

  it('keeps a master the tenant holds, whatever the workspace of a turn carries under its name', async () => {
    const held = { ...TENANT_HELD, body: MASTER }
    for (const body of [REVIEWER, MASTER])
      expect(await digestNamed([held, carried('shared', body)])).toBe('sha256:v1')
  })

  it('uses no master a workspace carries, and says what to do about it', async () => {
    const { reading } = worldOf({ held: { alpha: [carried('shared', MASTER)] } })
    const lookup = await reading.named({ tenant: alpha, turn }, 'reviewer')
    expect(lookup).toMatchObject({ kind: 'absent', held: true })
    expect(JSON.stringify(lookup)).toContain('a workspace carries no master')
  })

  it('a master a workspace carries hides neither the holding of the tenant nor the next workspace', async () => {
    expect(await digestNamed([TENANT_HELD, carried('shared', MASTER)])).toBe('sha256:v1')
    expect(await digestNamed([carried('first', MASTER), carried('second', REVIEWER)])).toBe(
      'sha256:second',
    )
  })

  it('lets a workspace carry a definition under the name of a master the tenant switched off', async () => {
    const off = { ...TENANT_HELD, body: MASTER, disabled: true }
    expect(await digestNamed([off, carried('shared', REVIEWER)])).toBe('sha256:shared')
  })

  it('keeps where a definition lies inside another package in its candidate, and reads it back from there', async () => {
    const carried: Held = { ...TENANT_HELD, asset: 'asset-plugin', within: 'agents/reviewer' }
    const { reading } = worldOf({ held: { alpha: [carried] } })
    const { entry } = entryOf(await reading.named({ tenant: alpha }, 'reviewer'))
    expect(entry.candidate.revision).toBe('asset-plugin#agents/reviewer')
    expect(entryOf(await reading.adopted({ tenant: alpha }, entry.candidate)).entry).toEqual(entry)
  })

  it('answers a candidate of another owner as no definition adoption of this deployment', async () => {
    const { reading } = worldOf({})
    expect(await reading.adopted({ tenant: alpha }, adoptionOf('someone', 'reviewer'))).toEqual({
      kind: 'absent',
      reason: 'the deployment brings no definition of this version, and brought none before',
    })
    expect(capabilityId('AgentDefinition', 'reviewer').ok).toBe(true)
  })
})
