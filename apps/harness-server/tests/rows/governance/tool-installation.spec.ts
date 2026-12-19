import { expect, it, vi } from 'vitest'
import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import { loadProductionRelease } from '../../../src/entry/tool-release.ts'
import { toolAssetPublication } from '../../../src/rows/governance/tool-assets.ts'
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
const publications = new Map(entries.map(entry => [entry.asset.name, toolAssetPublication(entry)]))
const byAsset = new Map([...publications.values()].map(value => [value.assetRef, value]))

function assets(
  events: string[],
  listed: () => Promise<unknown> = async () => heldNow(),
  read: (assetRef: string) => Promise<unknown> = async () => undefined,
) {
  const version = (assetRef: string) => {
    const { pinned, publicationRef } = byAsset.get(assetRef)!
    return {
      kind: 'version',
      version: {
        assetRef,
        category: publicationRef.category,
        name: publicationRef.name,
        version: pinned.version,
        source: pinned.source,
        body: pinned.body,
      },
    }
  }
  return {
    readAsset: async ({ assetRef }: { assetRef: string }) => {
      events.push(`asset:${assetRef}`)
      return (await read(assetRef)) ?? { kind: 'asset', asset: { revision: 1 } }
    },
    readVersion: async ({ assetRef }: { assetRef: string }) => version(assetRef),
    listHeld: listed,
    readHolding: async ({ holdingRef }: { holdingRef: string }) => {
      const value = publications.get(holdingRef.replace('harness.preinstalled.tool.', ''))!
      return {
        kind: 'holding',
        holding: { assetRef: value.assetRef, state: 'held', enabled: true, revision: 1 },
        selected: { version: value.pinned.version },
      }
    },
  } as unknown as Input['assets']
}

/** What a tenant holds after the release installed all of it: nothing of it is dropped. */
const heldNow = () => ({
  kind: 'page',
  items: entries.map(entry => ({
    name: entry.asset.name,
    holdingRef: `harness.preinstalled.tool.${entry.asset.name}`,
  })),
  next: null,
})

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
  concurrency: number,
  events: string[] = [],
  listed?: () => Promise<unknown>,
  read?: (assetRef: string) => Promise<unknown>,
): Input {
  return {
    principal: principal(),
    scope,
    epoch: 'epoch-1',
    release,
    concurrency,
    service: contributions as unknown as Input['service'],
    assets: assets(events, listed, read),
    organizationTargets: {
      readTarget: async () => ({ kind: 'found', retired: true, projection: { enabled: false } }),
    } as unknown as Input['organizationTargets'],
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
const assetRefs = entries.map(entry => toolAssetPublication(entry).assetRef)

it.each([3, 8])(
  'prepares the tools of a release side by side, at most %i at a time, and registers all their declarations in one contribution once every one is ready',
  async limit => {
    let inFlight = 0
    let peak = 0
    const events: string[] = []
    const read = async () => {
      inFlight += 1
      peak = Math.max(peak, inFlight)
      await turn()
      inFlight -= 1
      return undefined
    }
    const contributions = service(async command => {
      events.push('contribute')
      return registered(command)
    })
    expect(entries.length).toBeGreaterThan(limit)
    expect(
      await installToolGovernance(input(contributions, limit, events, undefined, read)),
    ).toEqual({ kind: 'installed' })
    expect(peak).toBe(limit)
    expect(contributions.contribute).toHaveBeenCalledTimes(1)
    const command = contributions.contribute.mock.calls[0]?.[1]
    expect(command?.declarations.map(each => each.reference.definitionId)).toEqual(definitionIds)
    expect(new Set(events.slice(0, -1))).toEqual(new Set(assetRefs.map(ref => `asset:${ref}`)))
    expect(events.at(-1)).toBe('contribute')
  },
)

it('asks the same operation again when the same epoch installs the same release a second time', async () => {
  const contributions = service(async command => registered(command))
  await installToolGovernance(input(contributions, 4))
  await installToolGovernance(input(contributions, 4))
  const [first, second] = contributions.contribute.mock.calls.map(([, command]) => command)
  expect(second?.operationId).toBe(first?.operationId)
  await installToolGovernance({ ...input(contributions, 4), epoch: 'epoch-2' })
  expect(contributions.contribute.mock.calls[2]?.[1].operationId).not.toBe(first?.operationId)
})

it('registers nothing when the asset of one tool cannot be published, and answers once the others are ready', async () => {
  const [failing] = assetRefs
  const ready = new Set<string>()
  const read = async (assetRef: string) => {
    if (assetRef === failing) return { kind: 'rejected' }
    await turn()
    await turn()
    ready.add(assetRef)
    return undefined
  }
  const contributions = service(async command => registered(command))
  expect(await installToolGovernance(input(contributions, 4, [], undefined, read))).toEqual({
    kind: 'unavailable',
    phase: 'assets',
  })
  expect(ready.size).toBe(entries.length - 1)
  expect(contributions.contribute).not.toHaveBeenCalled()
  expect(contributions.adopt).not.toHaveBeenCalled()
})

it('registers nothing when the settings source of the organization cannot be read', async () => {
  const contributions = service(async command => registered(command))
  const organizationTargets = {
    readTarget: async () => ({ kind: 'rejected', reason: 'unavailable' }),
  } as unknown as Input['organizationTargets']
  expect(await installToolGovernance({ ...input(contributions, 4), organizationTargets })).toEqual({
    kind: 'unavailable',
    phase: 'source',
  })
  expect(contributions.contribute).not.toHaveBeenCalled()
})

it.each([
  ['not known', () => ({ kind: 'unknown', operation: {} })],
  ['refused for one declaration', () => ({ kind: 'conflict', reason: 'definition', member: 3 })],
  [
    'registered with one lease not active',
    (command: Command) => {
      const answer = registered(command)
      answer.contributions[5]!.state = 'released'
      return answer
    },
  ],
  [
    'registered with a lease missing',
    (command: Command) => {
      const answer = registered(command)
      return { ...answer, contributions: answer.contributions.slice(1) }
    },
  ],
])('a contribution %s installs no tool and adopts nothing', async (_, answer) => {
  const contributions = service(async command => answer(command))
  expect(await installToolGovernance(input(contributions, 4))).toEqual({
    kind: 'unavailable',
    phase: 'contribute',
  })
  expect(contributions.contribute).toHaveBeenCalledTimes(1)
  expect(contributions.adopt).not.toHaveBeenCalled()
})

it('names the tool whose declaration the refusal points at', async () => {
  const contributions = service(async () => ({ kind: 'conflict', reason: 'definition', member: 3 }))
  const given = input(contributions, 4)
  await installToolGovernance(given)
  expect(given.warn).toHaveBeenCalledWith(
    `the governance declaration of the tool ${entries[3]!.asset.name} was refused: conflict`,
  )
})

it('writes no line when the refusal names no declaration', async () => {
  const given = input(
    service(async () => ({ kind: 'limited', resource: 'contributions' })),
    4,
  )
  expect(await installToolGovernance(given)).toEqual({ kind: 'unavailable', phase: 'contribute' })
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
  const given = input(contributions, 4)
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
    await installToolGovernance({ ...input(contributions, 4, [], nothingHeld), release: empty }),
  ).toEqual({ kind: 'installed' })
  expect(contributions.contribute).not.toHaveBeenCalled()
})

it('a tenant whose tools the release dropped cannot be read is not opened: nothing is installed', async () => {
  const contributions = service(async command => registered(command))
  const listed = async () => ({ kind: 'rejected', reason: 'unavailable' })
  expect(await installToolGovernance(input(contributions, 4, [], listed))).toEqual({
    kind: 'unavailable',
    phase: 'withdraw',
  })
  expect(contributions.contribute).not.toHaveBeenCalled()
})

it('takes up no other tool once it is told to stop, lets those in hand finish, and registers nothing', async () => {
  let halted = false
  const events: string[] = []
  const read = async () => {
    await turn()
    halted = true
    await turn()
    return undefined
  }
  const contributions = service(async command => registered(command))
  const limit = 3
  expect(entries.length).toBeGreaterThan(limit)
  expect(
    await installToolGovernance({
      ...input(contributions, limit, events, undefined, read),
      halted: () => halted,
    }),
  ).toEqual({ kind: 'unavailable', phase: 'stopped' })
  expect(events).toHaveLength(limit)
  expect(contributions.contribute).not.toHaveBeenCalled()
  expect(contributions.adopt).not.toHaveBeenCalled()
})

it('told to stop as the last tool becomes ready, it registers nothing', async () => {
  let halted = false
  let read = 0
  const contributions = service(async command => registered(command))
  expect(
    await installToolGovernance({
      ...input(contributions, entries.length, [], undefined, async () => {
        read += 1
        halted = read === entries.length
        return undefined
      }),
      halted: () => halted,
    }),
  ).toEqual({ kind: 'unavailable', phase: 'stopped' })
  expect(read).toBe(entries.length)
  expect(contributions.contribute).not.toHaveBeenCalled()
})

it('told to stop while the registration is in flight, it lets it finish and takes no step after it', async () => {
  let halted = false
  const contributions = service(async command => {
    halted = true
    await turn()
    return registered(command)
  })
  const given = { ...input(contributions, 4), halted: () => halted }
  expect(await installToolGovernance(given)).toEqual({ kind: 'unavailable', phase: 'stopped' })
  expect(contributions.contribute).toHaveBeenCalledTimes(1)
  expect(given.releaseSettings.rebase).not.toHaveBeenCalled()
  expect(contributions.adopt).not.toHaveBeenCalled()
})
