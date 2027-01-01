import { expect, it, vi } from 'vitest'
import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { loadProductionRelease } from '../../../src/entry/tool-release.ts'
import { toolAssetItem } from '../../../src/rows/governance/tool-installation-assets.ts'
import { installToolGovernance } from '../../../src/rows/governance/tool-installation.ts'
import { fixtureTenant } from '../../entry/support.ts'

type Input = Parameters<typeof installToolGovernance>[0]
type Command = { operationId: string; declarations: { reference: { definitionId: string } }[] }

const tenant = fixtureTenant('a')
const encoded = tenantCodec.encode(tenant)
if (!encoded.ok) throw new Error('fixture: tenant text')
const TENANT = encoded.value
const scope = {
  tenantRef: TENANT,
  deploymentId: 'test',
  logicalServiceId: 'harness-governance',
  visibility: { kind: 'tenant' as const, tenantRef: TENANT },
}

function principal() {
  const authority = inProcessPrincipalAuthority()
  const actor = authority.issuer.issueSystem({ component: 'governance-installation-fixture' })
  if (!('ok' in actor)) throw new Error('fixture: actor')
  const issued = authority.issuer.issueActingForTenant({
    actor: actor.ok,
    tenant,
    work: { owner: 'harness.governance', work: 'installation' },
  })
  if (!('ok' in issued)) throw new Error('fixture: principal')
  return issued.ok
}

const loaded = await loadProductionRelease()
if (loaded.kind !== 'trusted') throw new Error(JSON.stringify(loaded))
const release = loaded
const entries = release.manifest.entries

/** What a tenant holds after the release installed all of it: nothing of it is dropped. */
const heldNow = () => ({
  kind: 'page',
  items: entries.map(entry => ({
    name: entry.asset.name,
    holdingRef: `harness.preinstalled.tool.${entry.asset.name}`,
  })),
  next: null,
})

function assets(
  events: string[],
  options: Readonly<{
    removed?: readonly string[]
    listed?: () => Promise<unknown>
    install?: (input: {
      operationId: string
      items: readonly { assetRef: string }[]
    }) => Promise<unknown>
  }> = {},
) {
  const listed = options.listed ?? (async () => heldNow())
  return {
    listHeld: listed,
    domainRevision: async () => ({ kind: 'domain', revision: 0 }),
    installReleaseAssets: async (input: {
      operationId: string
      items: readonly { assetRef: string }[]
    }) => {
      events.push('assets')
      if (options.install !== undefined) return options.install(input)
      return {
        kind: 'committed',
        operationId: input.operationId,
        changed: true,
        items: input.items.map(item => ({
          assetRef: item.assetRef,
          holdingRef: `holding-${item.assetRef}`,
          status: 'ready',
        })),
      }
    },
    readHolding: async ({ holdingRef }: { holdingRef: string }) => ({
      kind: 'holding',
      holding: { holdingRef, state: options.removed?.includes(holdingRef) ? 'removed' : 'held' },
    }),
  } as unknown as Input['assets']
}

function organizationTargets(
  events: string[],
  options: Readonly<{
    provision?: (input: {
      operationId: string
      items: readonly { record: { target: unknown } }[]
    }) => Promise<unknown>
  }> = {},
) {
  return {
    provisionMany: async (input: {
      operationId: string
      items: readonly { record: { target: unknown } }[]
    }) => {
      events.push('sources')
      if (options.provision !== undefined) return options.provision(input)
      return {
        kind: 'committed',
        operationId: input.operationId,
        changed: true,
        items: input.items.map(item => ({
          target: item.record.target,
          status: 'ready',
          revision: 1,
        })),
      }
    },
  } as unknown as Input['organizationTargets']
}

function service(contribute: (command: Command) => Promise<unknown>) {
  const members: { contribution: unknown; definition: unknown }[] = []
  return {
    contribute: vi.fn(async (_access: unknown, command: Command) => {
      const result = await contribute(command)
      const leases = (result as { contributions?: { contribution: unknown }[] }).contributions ?? []
      for (const [at, lease] of leases.entries())
        members.push({
          contribution: lease.contribution,
          definition: command.declarations[at]?.reference,
        })
      return result
    }),
    readCatalog: async () => ({
      kind: 'page',
      completeness: 'complete',
      nextCursor: null,
      snapshot: {
        selectedDefinitions: members.map(member => member.definition),
        adoptionRevision: 1,
        declarationRevision: 1,
      },
      items: members.map(member => ({
        declaration: { reference: member.definition },
        contributions: [{ contribution: member.contribution, state: 'active' }],
        selectedTargets: [],
        availability: 'available',
      })),
    }),
    adopt: vi.fn(async (_access: unknown, _command: { complete: readonly unknown[] }) => ({
      kind: 'adopted',
    })),
  }
}

function input(
  contributions: ReturnType<typeof service>,
  events: string[] = [],
  options: Readonly<{
    removed?: readonly string[]
    listed?: () => Promise<unknown>
    install?: (input: {
      operationId: string
      items: readonly { assetRef: string }[]
    }) => Promise<unknown>
    provision?: (input: {
      operationId: string
      items: readonly { record: { target: unknown } }[]
    }) => Promise<unknown>
  }> = {},
): Input {
  return {
    principal: principal(),
    scope,
    epoch: 'epoch-1',
    release,
    service: contributions as unknown as Input['service'],
    assets: assets(events, options),
    organizationTargets: organizationTargets(events, options),
    releaseSettings: {
      observe: vi.fn(async () => ({ kind: 'current' as const })),
      rebase: vi.fn(),
    },
    warn: vi.fn(),
  }
}

const registered = (command: Command) => ({
  kind: 'registered',
  declarationRevision: 1,
  contributions: command.declarations.map(({ reference }) => ({
    state: 'active',
    contribution: { registrationId: reference.definitionId },
  })),
})
const turn = () => new Promise(resolve => setImmediate(resolve))
const definitionIds = entries.map(entry => entry.governance.declaration.reference.definitionId)

it('installs all tools in one asset batch and one settings batch, then registers all declarations in one contribution', async () => {
  const events: string[] = []
  const contributions = service(async command => {
    events.push('contribute')
    return registered(command)
  })
  const extra = { ...toolAssetItem(entries[0]!, TENANT), assetRef: 'harness.search.extra' }
  const given = { ...input(contributions, events), extraAssetItems: [extra] }
  expect(await installToolGovernance(given)).toEqual({ kind: 'installed' })
  expect(events).toEqual(['assets', 'sources', 'contribute'])
  expect(contributions.contribute).toHaveBeenCalledTimes(1)
  const command = contributions.contribute.mock.calls[0]?.[1]
  expect(command?.declarations.map(each => each.reference.definitionId)).toEqual(definitionIds)
})

it('asks the same operation again when the same epoch installs the same release a second time', async () => {
  const contributions = service(async command => registered(command))
  const events: string[] = []
  const first = input(contributions, events)
  await installToolGovernance(first)
  await installToolGovernance(first)
  const [a, b] = contributions.contribute.mock.calls.map(([, command]) => command)
  expect(b?.operationId).toBe(a?.operationId)
  await installToolGovernance({ ...first, epoch: 'epoch-2' })
  expect(contributions.contribute.mock.calls[2]?.[1].operationId).not.toBe(a?.operationId)
})

it('registers nothing when the asset batch rejects, and adopts nothing', async () => {
  const events: string[] = []
  const contributions = service(async command => registered(command))
  const given = input(contributions, events, {
    install: async () => ({ kind: 'rejected', reason: 'version_conflict' }),
  })
  expect(await installToolGovernance(given)).toEqual({ kind: 'unavailable', phase: 'assets' })
  expect(contributions.contribute).not.toHaveBeenCalled()
  expect(contributions.adopt).not.toHaveBeenCalled()
})

it('a tool whose asset or settings source is inactive selects no target, and the others are installed', async () => {
  const [offAsset, offSource] = entries
  const contributions = service(async command => registered(command))
  const given = input(contributions, [], {
    install: async batch => ({
      kind: 'committed',
      operationId: batch.operationId,
      changed: true,
      items: batch.items.map(item => ({
        assetRef: item.assetRef,
        holdingRef: `holding-${item.assetRef}`,
        status: item.assetRef === toolAssetItem(offAsset!, TENANT).assetRef ? 'inactive' : 'ready',
      })),
    }),
    provision: async batch => ({
      kind: 'committed',
      operationId: batch.operationId,
      changed: true,
      items: batch.items.map((item, at) => ({
        target: item.record.target,
        status: at === 1 ? 'inactive' : 'ready',
        revision: 1,
      })),
    }),
  })
  const adoptCollection = vi.fn(async () => ({ kind: 'installed' as const }))
  expect(await installToolGovernance({ ...given, adoptCollection })).toEqual({ kind: 'installed' })
  const [members] = adoptCollection.mock.calls[0] as unknown as [
    { definition: { definitionId: string }; selectedTargets: unknown[] }[],
  ]
  expect(
    members
      .filter(member => member.selectedTargets.length === 0)
      .map(m => m.definition.definitionId),
  ).toEqual([offAsset, offSource].map(e => e!.governance.declaration.reference.definitionId))
  expect(members).toHaveLength(entries.length)
})

it('a provider that cannot be installed is said once, and the other providers and every tool are installed', async () => {
  const provider = (name: string) => ({ ...toolAssetItem(entries[0]!, TENANT), assetRef: name })
  const batches: string[][] = []
  const contributions = service(async command => registered(command))
  const given = input(contributions, [], {
    install: async batch => {
      const refs = batch.items.map(item => item.assetRef)
      batches.push(refs)
      if (refs.includes('provider.taken')) return { kind: 'rejected', reason: 'holding_exists' }
      return {
        kind: 'committed',
        operationId: batch.operationId,
        changed: true,
        items: refs.map(assetRef => ({ assetRef, holdingRef: assetRef, status: 'ready' })),
      }
    },
  })
  const optionalAssetItems = [provider('provider.taken'), provider('provider.free')]
  expect(await installToolGovernance({ ...given, optionalAssetItems })).toEqual({
    kind: 'installed',
  })
  const tools = entries.map(entry => toolAssetItem(entry, TENANT).assetRef)
  expect(batches).toEqual([
    [...tools, 'provider.taken', 'provider.free'],
    tools,
    ['provider.taken'],
    ['provider.free'],
  ])
  expect(given.warn).toHaveBeenCalledTimes(1)
  expect(given.warn).toHaveBeenCalledWith(
    'the release asset provider.taken is not installed yet (holding_exists)',
  )
})

it.each(['install', 'provision'] as const)(
  'a lost reply of the %s batch is recognised by asking the same operation again, once',
  async step => {
    const asked: string[] = []
    const contributions = service(async command => registered(command))
    const base = input(contributions)
    const lose = <T extends { operationId: string }>(run: (batch: T) => Promise<unknown>) => {
      return async (batch: T) => {
        asked.push(batch.operationId)
        const result = await run(batch)
        return asked.length === 1 ? { kind: 'unknown', operationId: batch.operationId } : result
      }
    }
    const given =
      step === 'install'
        ? {
            ...base,
            assets: {
              ...base.assets,
              installReleaseAssets: lose(base.assets.installReleaseAssets),
            } as unknown as Input['assets'],
          }
        : {
            ...base,
            organizationTargets: {
              ...base.organizationTargets,
              provisionMany: lose(base.organizationTargets.provisionMany),
            } as unknown as Input['organizationTargets'],
          }
    expect(await installToolGovernance(given)).toEqual({ kind: 'installed' })
    expect(asked).toHaveLength(2)
    expect(asked[1]).toBe(asked[0])
  },
)

it('registers nothing when the settings source batch rejects', async () => {
  const events: string[] = []
  const contributions = service(async command => registered(command))
  const given = input(contributions, events, {
    provision: async () => ({ kind: 'rejected', reason: 'basis_changed' }),
  })
  expect(await installToolGovernance(given)).toEqual({ kind: 'unavailable', phase: 'source' })
  expect(contributions.contribute).not.toHaveBeenCalled()
})

it.each([
  ['not known', () => ({ kind: 'unknown', operation: {} }), 'unknown'],
  [
    'refused for one declaration',
    () => ({ kind: 'conflict', reason: 'definition', member: 3 }),
    `conflict: definition, at ${entries[3]!.asset.name}`,
  ],
  [
    'refused with no declaration named',
    () => ({ kind: 'limited', resource: 'contributions' }),
    'limited: contributions',
  ],
  [
    'the store refused',
    () => ({
      kind: 'unavailable',
      owner: 'sql-coordination',
      reason: 'queue_full',
      said: 'SELECT secret',
    }),
    'unavailable: queue_full',
  ],
  [
    'registered with one lease not active',
    (command: Command) => {
      const answer = registered(command)
      answer.contributions[5]!.state = 'released'
      return answer
    },
    `the lease of ${entries[5]!.asset.name} is released`,
  ],
  [
    'registered with a lease missing',
    (command: Command) => {
      const answer = registered(command)
      return { ...answer, contributions: answer.contributions.slice(1) }
    },
    `${String(entries.length - 1)} leases for ${String(entries.length)} declarations`,
  ],
])('a contribution %s installs no tool, adopts nothing and says why', async (_, answer, reason) => {
  const contributions = service(async command => answer(command))
  expect(await installToolGovernance(input(contributions))).toEqual({
    kind: 'unavailable',
    phase: 'contribute',
    reason,
  })
  expect(contributions.contribute).toHaveBeenCalledTimes(1)
  expect(contributions.adopt).not.toHaveBeenCalled()
})

it('names the tool whose declaration the refusal points at', async () => {
  const contributions = service(async () => ({ kind: 'conflict', reason: 'definition', member: 3 }))
  const given = input(contributions)
  await installToolGovernance(given)
  expect(given.warn).toHaveBeenCalledWith(
    `the governance declaration of the tool ${entries[3]!.asset.name} was refused: conflict`,
  )
})

it('writes no line when the refusal names no declaration', async () => {
  const given = input(service(async () => ({ kind: 'limited', resource: 'contributions' })))
  expect(await installToolGovernance(given)).toMatchObject({
    kind: 'unavailable',
    phase: 'contribute',
  })
  expect(given.warn).not.toHaveBeenCalled()
})

/** The release with its first tool declaring no settings and no permission settings: every tool of the release has some now. */
function withOneUnconfigured(given: typeof release): typeof release {
  const [first, ...rest] = given.manifest.entries
  if (first === undefined) throw new Error('fixture: the release has no tool')
  const declaration = first.governance.declaration
  const bare = {
    ...first,
    governance: {
      ...first.governance,
      declaration: {
        ...declaration,
        settings: [],
        permissions: declaration.permissions.map(permission => ({ ...permission, settings: null })),
      },
    },
  }
  return { ...given, manifest: { ...given.manifest, entries: [bare, ...rest] } }
}

it('reconciles the settings of every tool that has a settings definition, once each, after the registration', async () => {
  const events: string[] = []
  const contributions = service(async command => {
    events.push('contribute')
    return registered(command)
  })
  const given = input(contributions, events)
  const observe = vi.fn(async () => {
    events.push('observe')
    return { kind: 'current' as const }
  })
  const mixed = withOneUnconfigured(release)
  const configured = mixed.manifest.entries.filter(
    entry => entry.governance.declaration.settings.length === 1,
  )
  expect(configured.length).toBeGreaterThan(0)
  expect(configured.length).toBeLessThan(mixed.manifest.entries.length)
  expect(
    await installToolGovernance({
      ...given,
      release: mixed,
      releaseSettings: { ...given.releaseSettings, observe },
    }),
  ).toEqual({ kind: 'installed' })
  expect(observe).toHaveBeenCalledTimes(configured.length)
  expect(events.indexOf('contribute')).toBeLessThan(events.indexOf('observe'))
})

it('a release with no tools registers nothing and adopts an empty collection of its tools', async () => {
  const contributions = service(async command => registered(command))
  const empty = { ...release, manifest: { ...release.manifest, entries: [] } }
  const nothingHeld = async () => ({ kind: 'page', items: [], next: null })
  expect(
    await installToolGovernance({
      ...input(contributions, [], { listed: nothingHeld }),
      release: empty,
    }),
  ).toEqual({ kind: 'installed' })
  expect(contributions.contribute).not.toHaveBeenCalled()
})

it('a tenant whose tools the release dropped cannot be read is not opened: nothing is installed', async () => {
  const contributions = service(async command => registered(command))
  const listed = async () => ({ kind: 'rejected', reason: 'unavailable' })
  expect(await installToolGovernance(input(contributions, [], { listed }))).toEqual({
    kind: 'unavailable',
    phase: 'withdraw',
  })
  expect(contributions.contribute).not.toHaveBeenCalled()
})

it('told to stop before the batches, installs nothing and registers nothing', async () => {
  const events: string[] = []
  const contributions = service(async command => registered(command))
  expect(
    await installToolGovernance({
      ...input(contributions, events),
      halted: () => true,
    }),
  ).toEqual({ kind: 'unavailable', phase: 'stopped' })
  expect(events).toEqual([])
  expect(contributions.contribute).not.toHaveBeenCalled()
})

it('told to stop as the source batch finishes, registers nothing', async () => {
  let halted = false
  const events: string[] = []
  const contributions = service(async command => registered(command))
  expect(
    await installToolGovernance({
      ...input(contributions, events, {
        provision: async input => {
          halted = true
          return {
            kind: 'committed',
            operationId: input.operationId,
            changed: true,
            items: input.items.map(item => ({
              target: item.record.target,
              status: 'ready',
              revision: 1,
            })),
          }
        },
      }),
      halted: () => halted,
    }),
  ).toEqual({ kind: 'unavailable', phase: 'stopped' })
  expect(contributions.contribute).not.toHaveBeenCalled()
})

it('told to stop while the registration is in flight, it lets it finish and takes no step after it', async () => {
  let halted = false
  const contributions = service(async command => {
    halted = true
    await turn()
    return registered(command)
  })
  const given = { ...input(contributions), halted: () => halted }
  expect(await installToolGovernance(given)).toEqual({ kind: 'unavailable', phase: 'stopped' })
  expect(contributions.contribute).toHaveBeenCalledTimes(1)
  expect(given.releaseSettings.rebase).not.toHaveBeenCalled()
  expect(contributions.adopt).not.toHaveBeenCalled()
})

it('looks after the settings of every other release asset the tenant holds, and not of one it removed', async () => {
  const given = input(
    service(async command => registered(command)),
    [],
    { removed: ['gone'] },
  )
  const asset = (name: string) => {
    const item = toolAssetItem(entries[0]!, TENANT)
    return { ...item, assetRef: `harness.${name}`, holding: { ...item.holding, holdingRef: name } }
  }
  await installToolGovernance({
    ...given,
    extraAssetItems: [asset('search')],
    optionalAssetItems: [asset('provider'), asset('gone')],
  })
  const observed = vi.mocked(given.releaseSettings.observe).mock.calls
  const asked = observed.flatMap(([target]) => ('holdingRef' in target ? [target.holdingRef] : []))
  expect(asked).toEqual(expect.arrayContaining(['search', 'provider']))
  expect(asked).not.toContain('gone')
})
