// The declaration of a held capability lives and dies with its holding: four states, three events.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GovernanceCollectionMember } from '@omne-harness/governance-local'
import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  sameTarget,
  type SettingsPageKey,
  type SettingsPageRequest,
  type SettingsTarget,
} from '@omne-harness/settings'
import { canonicalDigest } from '@omne-harness/tool'
import {
  categoryGateRelease,
  gatedSettings,
  type CategoryGateTemplate,
} from '../../../src/entry/category-gates.ts'
import type { PermissionDeclaration } from '../../../src/entry/permission-declarations.ts'
import {
  createCategoryCapabilities,
  type CategoryCapabilitiesOptions,
} from '../../../src/rows/governance/category-capabilities.ts'
import {
  MAX_DECLARED_BYTES,
  MAX_SCOPE_LEASES,
} from '../../../src/rows/governance/category-registration.ts'
import type { GovernedCategoryCapability } from '../../../src/rows/governance/governed-capabilities.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TEMPLATE: CategoryGateTemplate = {
  category: 'probe',
  ownerId: 'test.probe-gates',
  gates: [
    {
      id: 'invoke',
      title: '调用',
      description: '{name} 的每个动作都按这一项放行。',
      default: 'ask',
    },
  ],
}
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
const domain = {
  scope: { kind: 'tenant' as const, tenant: TENANT },
  transactionDomain: 'tenant.governance',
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

const OTHER: CategoryGateTemplate = { ...TEMPLATE, category: 'other', ownerId: 'test.other-gates' }
function held(
  name: string,
  over: Partial<Pick<GovernedCategoryCapability, 'enabled' | 'template'>> & {
    version?: string
    registrar?: CategoryGateTemplate
  } = {},
): GovernedCategoryCapability {
  const registrar = over.registrar ?? TEMPLATE
  const reference = {
    assetRef: `asset-${name}`,
    category: registrar.category,
    name,
    version: over.version ?? '1',
    source: 'tenant',
    bodyDigest: 'a'.repeat(64),
  }
  const release = categoryGateRelease({
    template: registrar,
    publication: reference,
    settings: gatedSettings(registrar, name, null),
  })
  if (release === undefined) throw new Error('fixture: release')
  return {
    template: over.template ?? registrar,
    target: { kind: 'asset', holdingRef: `held-${name}`, scopeRef: TENANT },
    enabled: over.enabled ?? true,
    publication: { kind: 'asset', reference },
    ...release,
  }
}

type Contribution = GovernanceCollectionMember['contribution']
type Lease = { contribution: Contribution; reference: unknown; state: 'active' | 'released' }

type Requested = Readonly<{ targets: readonly SettingsTarget[]; page?: SettingsPageRequest }>

// What the capture of one projection read asks for: targets by name, or one page of what the tenant holds.
function requestOf(input: unknown): Requested {
  const found: Requested[] = []
  JSON.stringify(input, (key, value) => {
    if (key === 'request' && Array.isArray((value as Partial<Requested>).targets))
      found.push(value as Requested)
    return value
  })
  return found[0] ?? { targets: [] }
}

const keyOf = ({ publication: { reference } }: GovernedCategoryCapability): SettingsPageKey => [
  reference.category,
  reference.name,
]
function pageOf(
  holdings: readonly GovernedCategoryCapability[],
  { categories, after, limit }: SettingsPageRequest,
) {
  const text = (key: SettingsPageKey) => JSON.stringify(key)
  const left = holdings
    .filter(each => categories?.includes(keyOf(each)[0]) !== false)
    .filter(each => after === null || text(keyOf(each)) > text(after))
    .toSorted((a, b) => (text(keyOf(a)) < text(keyOf(b)) ? -1 : 1))
  const taken = left.slice(0, limit)
  return { held: taken, next: taken.length < left.length ? keyOf(taken.at(-1)!) : null }
}

function world(
  tools: readonly GovernanceCollectionMember[] = [],
  templates = [TEMPLATE],
  over: Partial<CategoryCapabilitiesOptions> = {},
) {
  let holdings: readonly GovernedCategoryCapability[] | 'unreadable' | 'stopped' = []
  const calls: string[] = []
  const operations = new Map<string, Lease[]>()
  const failures = new Map<string, unknown>()
  let registered = 0
  const leases: Lease[] = tools.map(tool => ({
    contribution: tool.contribution,
    reference: tool.definition,
    state: 'active',
  }))
  let selected: readonly GovernanceCollectionMember[] = []
  const answers = {
    contribute: [] as (string | Readonly<Record<string, unknown>>)[],
    withdraw: [] as string[],
    adopt: [] as string[],
  }
  let running = 0
  let overlapped = false
  const declared = new Set<PermissionDeclaration>()
  const names = () =>
    [...declared].map(entry => `${entry.asset.category}.${entry.asset.name}`).sort()
  const declaredAtContribute: string[][] = []
  const sources = new Map<string, unknown>()
  let sourcesReadable = true
  let adoptionTurns = 0
  let room = Number.POSITIVE_INFINITY
  let onRead = () => {}
  const asked: (readonly SettingsTarget[])[] = []

  const service = {
    async contribute(
      _access: unknown,
      command: {
        operationId: string
        contributorId: string
        generation: string
        declarations: readonly { reference: unknown }[]
      },
    ) {
      calls.push(`contribute:${command.operationId}`)
      declaredAtContribute.push(names())
      // An operation that ended in a failure answers that failure whenever it is asked again.
      const failed = failures.get(command.operationId)
      if (failed !== undefined) return failed
      const forced = answers.contribute.shift()
      if (typeof forced === 'object') {
        failures.set(command.operationId, forced)
        return forced
      }
      if (forced === 'lost') return { kind: 'unknown' }
      const leased = leases.filter(lease => lease.state === 'active').length
      if (leased + command.declarations.length > room && !operations.has(command.operationId)) {
        const limited = { kind: 'limited', resource: 'active-items' }
        failures.set(command.operationId, limited)
        return limited
      }
      const known = operations.get(command.operationId)
      const made =
        known ??
        command.declarations.map(({ reference }): Lease => ({
          contribution: {
            scope,
            contributorId: command.contributorId,
            generation: command.generation,
            registrationId: `registration-${String((registered += 1))}`,
          },
          reference,
          state: 'active',
        }))
      if (known === undefined) {
        operations.set(command.operationId, made)
        leases.push(...made)
      }
      if (forced !== undefined) return { kind: forced }
      return {
        kind: 'registered',
        contributions: made.map(lease => ({
          state: lease.state,
          contribution: lease.contribution,
        })),
      }
    },
    async withdraw(_access: unknown, command: { operationId: string; contribution: Contribution }) {
      calls.push(`withdraw:${command.contribution.registrationId}`)
      const forced = answers.withdraw.shift()
      if (forced !== undefined) return { kind: forced }
      const lease = leases.find(
        item => item.contribution.registrationId === command.contribution.registrationId,
      )
      if (lease === undefined) return { kind: 'denied' }
      const before = lease.state
      lease.state = 'released'
      return { kind: before === 'active' ? 'released' : 'already-released' }
    },
    async readCatalog(_access: unknown, asking: { cursor: string | null; limit: number }) {
      const all = leases.filter(lease => lease.state === 'active')
      const from = Number(asking.cursor ?? 0)
      const active = all.slice(from, from + asking.limit)
      return {
        kind: 'page',
        completeness: 'complete',
        nextCursor: from + asking.limit < all.length ? String(from + asking.limit) : null,
        snapshot: {
          selectedDefinitions: selected.map(member => member.definition),
          adoptionRevision: 1,
          declarationRevision: 1,
        },
        items: active.map(lease => ({
          declaration: { reference: lease.reference },
          contributions: [{ contribution: lease.contribution, state: lease.state }],
          selectedTargets:
            selected.find(
              member =>
                canonicalDigest(member.contribution) === canonicalDigest(lease.contribution),
            )?.selectedTargets ?? [],
          availability: 'available',
        })),
      }
    },
    async adopt(_access: unknown, command: { complete: readonly GovernanceCollectionMember[] }) {
      calls.push(`adopt:${String(command.complete.length)}`)
      for (let turn = 0; turn < adoptionTurns; turn++)
        await new Promise(resolve => setImmediate(resolve))
      const forced = answers.adopt.shift()
      if (forced !== undefined) return { kind: forced }
      selected = command.complete.map(member => ({
        ...member,
        definition: leases.find(
          lease => canonicalDigest(lease.contribution) === canonicalDigest(member.contribution),
        )?.reference as GovernanceCollectionMember['definition'],
      }))
      return { kind: 'adopted' }
    },
  }

  const options: CategoryCapabilitiesOptions = {
    templates,
    scope,
    domain,
    storage: {
      async read(input: unknown) {
        onRead()
        const { targets: named, page } = requestOf(input)
        asked.push(named)
        running += 1
        if (running > 1) overlapped = true
        await new Promise(resolve => setImmediate(resolve))
        running -= 1
        if (holdings === 'stopped')
          return { kind: 'read', output: { kind: 'stopped', participant: 'fixture', reply: {} } }
        const response =
          holdings === 'unreadable'
            ? holdings
            : page === undefined
              ? {
                  held: holdings.filter(each =>
                    named.some(target => sameTarget(target, each.target)),
                  ),
                  next: null,
                }
              : pageOf(holdings, page)
        return response === 'unreadable'
          ? { kind: 'unavailable', reason: 'closed' }
          : { kind: 'read', output: { kind: 'completed', response } }
      },
    } as never,
    read: { handler: 'fixture.read', protocol: '1' },
    principal: principal(),
    organizationId: 'org-1',
    organizationTargets: {
      async readTarget(target: unknown) {
        if (!sourcesReadable) return { kind: 'rejected', reason: 'unavailable' }
        const record = sources.get(canonicalDigest(target))
        return record === undefined
          ? { kind: 'not_found' }
          : { kind: 'found', retired: false, projection: record }
      },
      async provisionMany(input: {
        operationId: string
        items: readonly { record: { target: unknown } }[]
      }) {
        return {
          kind: 'committed',
          operationId: input.operationId,
          changed: true,
          items: input.items.map(item => {
            const key = canonicalDigest(item.record.target)
            const existing = sources.get(key) as { ownerRevision?: number } | undefined
            const revision = existing?.ownerRevision ?? 1
            sources.set(key, {
              ...item.record,
              enabled: true,
              ownerRevision: revision,
            })
            return { target: item.record.target, status: 'ready', revision }
          }),
        }
      },
    } as never,
    declare(declaration) {
      declared.add(declaration)
      return () => declared.delete(declaration)
    },
    warn: message => calls.push(`warn:${message}`),
    ...over,
  }
  const capabilities = createCategoryCapabilities(options)
  const opened = (epoch = 'epoch-1') =>
    capabilities.open({ epoch, service: service as never, tools })
  return {
    capabilities,
    opened,
    calls,
    answers,
    hold(next: typeof holdings) {
      holdings = next
    },
    async changed() {
      capabilities.changed()
      await capabilities.settled()
    },
    stateOf: (name: string, category = 'probe') => capabilities.stateOf({ category, name }),
    declaredNames: names,
    declaredAtContribute: () => declaredAtContribute.splice(0),
    activeLeases: () => leases.filter(lease => lease.state === 'active').length,
    selectedCount: () => selected.length,
    overlapped: () => overlapped,
    /** The scope has items for this many declarations. */
    roomFor(declarations: number) {
      room = declarations
    },
    sourcesUnreadable() {
      sourcesReadable = false
    },
    /** One adoption takes this many turns of the loop, so that askings arrive while it runs. */
    adoptionTakes(turns: number) {
      adoptionTurns = turns
    },
    asked: () => asked.splice(0),
    whenReading(then: () => void) {
      onRead = then
    },
    take() {
      return calls.splice(0).map(call => call.replace(/:sha256:.*/, ''))
    },
  }
}

describe('from no declaration', () => {
  it('a holding that appears is registered and the whole collection is adopted', async () => {
    const w = world()
    expect(await w.opened()).toEqual({ kind: 'installed' })
    w.take()
    w.hold([held('alpha')])
    await w.changed()
    expect(w.take()).toEqual(['contribute', 'adopt:1'])
    expect(w.declaredNames()).toEqual(['probe.alpha'])
    expect(w.capabilities.owners()).toMatchObject([
      { ownerId: 'test.probe-gates', enforcementBindings: [{ capabilityId: 'probe.alpha' }] },
    ])
  })

  it('opening the governance reconciles with what is held then', async () => {
    const w = world()
    w.hold([held('alpha'), held('beta')])
    expect(await w.opened()).toEqual({ kind: 'installed' })
    expect(w.take()).toEqual(['contribute', 'adopt:2'])
    expect(w.declaredNames()).toEqual(['probe.alpha', 'probe.beta'])
  })

  it('each opening asks for the settings source as an operation of its own', async () => {
    const asked: string[] = []
    const organizationTargets = {
      readTarget: async () => ({ kind: 'found', projection: { ownerRevision: 1 } }),
      provisionMany: async ({ operationId }: { operationId: string }) => {
        asked.push(operationId)
        return { kind: 'committed', items: [{ status: 'ready' }] }
      },
    } as never
    for (const epoch of ['epoch-1', 'epoch-2']) {
      const w = world([], [TEMPLATE], { organizationTargets })
      w.hold([held('alpha')])
      await w.opened(epoch)
    }
    expect(asked).toHaveLength(2)
    expect(asked[0]).not.toBe(asked[1])
  })

  it('a holding published with older wording of the same gates is registered and adopted', async () => {
    const w = world()
    await w.opened()
    w.take()
    w.hold([
      held('alpha', {
        template: {
          ...TEMPLATE,
          gates: [
            {
              id: 'invoke',
              title: '旧的说法',
              description: '{name} 的每个动作都按这一项放行。',
              default: 'ask',
            },
          ],
        },
      }),
    ])
    await w.changed()
    expect(w.take()).toEqual(['contribute', 'adopt:1'])
    expect(w.declaredNames()).toEqual(['probe.alpha'])
  })

  it.each([
    ['a disabled holding', held('alpha', { enabled: false })],
    [
      'a holding whose template the assembly did not name',
      held('alpha', {
        template: {
          ...TEMPLATE,
          gates: [
            {
              id: 'invoke',
              title: '调用',
              description: '{name} 的每个动作都按这一项放行。',
              default: 'auto',
            },
          ],
        },
      }),
    ],
  ])('%s is not registered', async (_name, holding) => {
    const w = world()
    await w.opened()
    w.take()
    w.hold([holding])
    await w.changed()
    expect(w.take()).toEqual([])
    expect(w.declaredNames()).toEqual([])
    expect(w.capabilities.owners()).toEqual([
      { ownerId: 'test.probe-gates', enforcementBindings: [] },
    ])
  })
})

describe('from a registered declaration that is not adopted', () => {
  it('a later reconciliation recalls the registration by its operation and adopts', async () => {
    const w = world()
    await w.opened()
    w.hold([held('alpha')])
    w.answers.adopt.push('unavailable')
    await w.changed()
    expect(w.declaredNames()).toEqual([])
    w.take()
    await w.changed()
    expect(w.take()).toEqual(['adopt:1'])
    expect(w.activeLeases()).toBe(1)
    expect(w.declaredNames()).toEqual(['probe.alpha'])
  })

  it('a holding that goes before the adoption is withdrawn', async () => {
    const w = world()
    await w.opened()
    w.hold([held('alpha')])
    w.answers.adopt.push('unavailable')
    await w.changed()
    w.take()
    w.hold([])
    await w.changed()
    expect(w.take()).toEqual(['withdraw:registration-1'])
    expect(w.activeLeases()).toBe(0)
    expect(w.declaredNames()).toEqual([])
  })
})

describe('from an adopted declaration', () => {
  async function adopted() {
    const w = world()
    w.hold([held('alpha'), held('beta')])
    await w.opened()
    w.take()
    return w
  }

  it('a change that leaves the holdings as they are registers, withdraws and adopts nothing', async () => {
    const w = await adopted()
    await w.changed()
    expect(w.take()).toEqual([])
    expect(w.declaredNames()).toEqual(['probe.alpha', 'probe.beta'])
  })

  it('a holding that is removed or disabled is withdrawn and the rest is adopted again', async () => {
    const w = await adopted()
    w.hold([held('alpha', { enabled: false }), held('beta')])
    await w.changed()
    expect(w.take()).toEqual(['withdraw:registration-1', 'adopt:1'])
    expect(w.declaredNames()).toEqual(['probe.beta'])
    w.hold([])
    await w.changed()
    expect(w.take()).toEqual(['withdraw:registration-2', 'adopt:0'])
    expect(w.declaredNames()).toEqual([])
  })

  it('a holding that comes back is registered by a new operation, never by the released lease', async () => {
    const w = await adopted()
    w.hold([held('beta')])
    await w.changed()
    w.take()
    w.hold([held('alpha'), held('beta')])
    await w.changed()
    expect(w.take()).toEqual(['contribute', 'adopt:2'])
    expect(w.activeLeases()).toBe(2)
    expect(w.declaredNames()).toEqual(['probe.alpha', 'probe.beta'])
  })

  it('another version of a holding replaces its declaration', async () => {
    const w = await adopted()
    w.hold([held('alpha', { version: '2' }), held('beta')])
    await w.changed()
    expect(w.take()).toEqual(['withdraw:registration-1', 'contribute', 'adopt:2'])
    expect(w.declaredNames()).toEqual(['probe.alpha', 'probe.beta'])
  })

  it('while another version of a holding is being registered, its gate stays declared; a holding removed meanwhile goes at once', async () => {
    const w = await adopted()
    w.declaredAtContribute()
    w.hold([held('alpha', { version: '2' })])
    await w.changed()
    expect(w.declaredAtContribute()).toEqual([['probe.alpha']])
    expect(w.declaredNames()).toEqual(['probe.alpha'])
  })
})

describe('a reconciliation that did not come to its end', () => {
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => void vi.useRealTimers())
  const adoptions = (w: ReturnType<typeof world>) =>
    w.take().filter(call => call.startsWith('adopt')).length
  /** An open tenant that comes to hold alpha while this goes wrong. */
  async function failing(wrong: (w: ReturnType<typeof world>) => void) {
    const w = world()
    await w.opened()
    w.hold([held('alpha')])
    wrong(w)
    await w.changed()
    w.take()
    return w
  }
  const passed = async (w: ReturnType<typeof world>, ms: number) => {
    await vi.advanceTimersByTimeAsync(ms)
    await w.capabilities.settled()
  }

  it.each([
    [
      'its adoption did not happen',
      (w: ReturnType<typeof world>) => w.answers.adopt.push('unavailable'),
    ],
    [
      'a registration is not known',
      (w: ReturnType<typeof world>) => w.answers.contribute.push('unknown'),
    ],
    [
      'a registration is not known, of which the catalog has no lease',
      (w: ReturnType<typeof world>) => w.answers.contribute.push('lost'),
    ],
  ])('is tried again when %s, with nothing changed and nobody asking', async (_why, wrong) => {
    const w = await failing(wrong)
    expect(w.declaredNames()).toEqual([])
    await passed(w, 1_000)
    expect(w.declaredNames()).toEqual(['probe.alpha'])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is tried again when what the tenant holds could not be read', async () => {
    const w = await failing(each => each.hold('unreadable'))
    w.hold([held('alpha')])
    await passed(w, 1_000)
    expect(w.declaredNames()).toEqual(['probe.alpha'])
    const reader = world()
    reader.hold('unreadable')
    await reader.capabilities.follow()
    reader.hold([held('alpha')])
    await passed(reader, 1_000)
    expect(reader.declaredNames()).toEqual(['probe.alpha'])
  })

  it('while it keeps failing the pauses grow to a bound, a change meanwhile is judged at once, and an end starts the pauses anew', async () => {
    const w = await failing(each =>
      each.answers.adopt.push(...Array.from({ length: 30 }, () => 'unavailable')),
    )
    await passed(w, 1_000)
    expect(adoptions(w)).toBe(1)
    await passed(w, 4_999)
    expect(adoptions(w)).toBe(0)
    await passed(w, 1)
    expect(adoptions(w)).toBe(1)
    for (let round = 0; round < 10; round += 1) await passed(w, 30_000)
    expect(adoptions(w)).toBe(10)
    await w.changed()
    expect(adoptions(w)).toBe(1)
    await passed(w, 29_999)
    expect(adoptions(w)).toBe(0)
    w.answers.adopt.length = 0
    await passed(w, 1)
    expect(w.declaredNames()).toEqual(['probe.alpha'])
    w.hold([held('alpha'), held('beta')])
    w.answers.adopt.push('unavailable')
    await w.changed()
    await passed(w, 1_000)
    expect(w.declaredNames()).toEqual(['probe.alpha', 'probe.beta'])
  })

  it('is not tried again after closing', async () => {
    const w = await failing(each => each.answers.adopt.push('unavailable'))
    w.capabilities.close()
    await passed(w, 600_000)
    expect(w.take()).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('one contribution for each registrar', () => {
  it('the holdings of two registrars are registered in two contributions, one for each', async () => {
    const w = world([], [TEMPLATE, OTHER])
    w.hold([held('alpha'), held('beta'), held('gamma', { registrar: OTHER })])
    expect(await w.opened()).toEqual({ kind: 'installed' })
    expect(w.take()).toEqual(['contribute', 'contribute', 'adopt:3'])
    expect(w.declaredNames()).toEqual(['other.gamma', 'probe.alpha', 'probe.beta'])
  })

  it('a refusal naming one declaration refuses that holding alone, and the others are registered together', async () => {
    const w = world()
    w.hold([held('alpha'), held('beta'), held('gamma')])
    w.answers.contribute.push({ kind: 'conflict', reason: 'definition', member: 1 })
    expect(await w.opened()).toEqual({ kind: 'installed' })
    expect(w.take()).toEqual([
      'contribute',
      'contribute',
      'warn:the gated capability probe/beta is not registered: its registration was refused',
      'adopt:2',
    ])
    expect(w.declaredNames()).toEqual(['probe.alpha', 'probe.gamma'])
    expect(w.capabilities.refused()).toEqual([
      { category: 'probe', name: 'beta', reason: 'registration' },
    ])
  })

  it('a refusal naming no declaration refuses every holding of the registrar: the same holdings ask that operation again, other holdings a new one', async () => {
    const w = world()
    w.hold([held('alpha'), held('beta')])
    w.answers.contribute.push({ kind: 'conflict', reason: 'operation' })
    expect(await w.opened()).toEqual({ kind: 'installed' })
    const asked = w.calls.filter(call => call.startsWith('contribute:'))
    expect(w.take()).toEqual([
      'contribute',
      'warn:the gated capability probe/alpha is not registered: its registration was refused',
      'warn:the gated capability probe/beta is not registered: its registration was refused',
    ])
    const both = [
      { category: 'probe', name: 'alpha', reason: 'registration' },
      { category: 'probe', name: 'beta', reason: 'registration' },
    ]
    expect(w.capabilities.refused()).toEqual(both)
    await w.changed()
    expect(w.calls.filter(call => call.startsWith('contribute:'))).toEqual(asked)
    w.take()
    expect(w.capabilities.refused()).toEqual(both)
    w.hold([held('alpha'), held('beta'), held('gamma')])
    await w.changed()
    expect(w.take()).toEqual(['contribute', 'adopt:3'])
    expect(w.capabilities.refused()).toEqual([])
  })

  it('a registration not known is asked again as it was, even when the holdings changed meanwhile', async () => {
    const w = world()
    await w.opened()
    w.take()
    w.hold([held('alpha')])
    w.answers.contribute.push('unknown')
    await w.changed()
    const [asked] = w.calls.filter(call => call.startsWith('contribute:'))
    w.calls.splice(0)
    w.hold([held('alpha'), held('beta')])
    await w.changed()
    const again = w.calls.filter(call => call.startsWith('contribute:'))
    expect(again).toHaveLength(2)
    expect(again[0]).toBe(asked)
    expect(w.activeLeases()).toBe(2)
    expect(w.declaredNames()).toEqual(['probe.alpha', 'probe.beta'])
  })
})

describe('answers that register less than was asked', () => {
  const refusedAs = (...names: string[]) =>
    names.map(name => ({ category: 'probe', name, reason: 'registration' }))
  const contribution = {
    scope,
    contributorId: TEMPLATE.ownerId,
    generation: 'epoch-1',
    registrationId: 'elsewhere',
  }

  it('a refusal naming the only holding asked refuses it and asks nothing more', async () => {
    const w = world()
    w.hold([held('alpha')])
    w.answers.contribute.push({ kind: 'conflict', reason: 'definition', member: 0 })
    expect(await w.opened()).toEqual({ kind: 'installed' })
    expect(w.take()).toEqual([
      'contribute',
      'warn:the gated capability probe/alpha is not registered: its registration was refused',
    ])
    expect(w.capabilities.refused()).toEqual(refusedAs('alpha'))
  })

  it.each([
    ['with a lease missing', { kind: 'registered', declarationRevision: 1, contributions: [] }],
    [
      'with its lease no longer active',
      {
        kind: 'registered',
        declarationRevision: 1,
        contributions: [{ state: 'released', contribution }],
      },
    ],
  ])('a registration answered %s leases nothing and refuses the holding', async (_, answer) => {
    const w = world()
    w.hold([held('alpha')])
    w.answers.contribute.push(answer)
    expect(await w.opened()).toEqual({ kind: 'installed' })
    expect(w.take()).toEqual([
      'contribute',
      'warn:the gated capability probe/alpha is not registered: its registration was refused',
    ])
    expect(w.capabilities.refused()).toEqual(refusedAs('alpha'))
    expect(w.declaredNames()).toEqual([])
  })

  it('a holding whose settings source cannot be read is refused without asking to register it', async () => {
    const w = world()
    w.sourcesUnreadable()
    w.hold([held('alpha')])
    expect(await w.opened()).toEqual({ kind: 'installed' })
    expect(w.take()).toEqual([
      'warn:the gated capability probe/alpha is not registered: its registration was refused',
    ])
    expect(w.capabilities.refused()).toEqual(refusedAs('alpha'))
  })

  it('a holding disabled and enabled again is registered by a new operation, with a new lease', async () => {
    const w = world()
    w.hold([held('alpha')])
    await w.opened()
    const [first] = w.calls.filter(call => call.startsWith('contribute:'))
    w.take()
    w.hold([])
    await w.changed()
    expect(w.take()).toEqual(['withdraw:registration-1', 'adopt:0'])
    w.hold([held('alpha')])
    await w.changed()
    const again = w.calls.filter(call => call.startsWith('contribute:'))
    expect(again).toHaveLength(1)
    expect(again[0]).not.toBe(first)
    expect(w.activeLeases()).toBe(1)
    expect(w.declaredNames()).toEqual(['probe.alpha'])
    w.take()
    w.hold([])
    await w.changed()
    w.hold([held('alpha')])
    await w.changed()
    const third = w.calls.filter(call => call.startsWith('contribute:'))
    expect(third).toHaveLength(1)
    expect([first, ...again]).not.toContain(third[0])
    expect(w.activeLeases()).toBe(1)
    expect(w.declaredNames()).toEqual(['probe.alpha'])
  })

  it('a registration still not known is asked again alone and is pending meanwhile, refused by nobody; once known it is asked no more', async () => {
    const w = world()
    await w.opened()
    w.take()
    w.hold([held('alpha')])
    w.answers.contribute.push('unknown')
    await w.changed()
    expect(w.capabilities.refused()).toEqual([])
    const [asked] = w.calls.filter(call => call.startsWith('contribute:'))
    w.calls.splice(0)
    w.answers.contribute.push('unknown')
    await w.changed()
    expect(w.calls.filter(call => call.startsWith('contribute:'))).toEqual([asked])
    expect(w.capabilities.refused()).toEqual([])
    w.calls.splice(0)
    // Asking for its state is what asks the registration again: no change event is needed.
    expect(await w.stateOf('alpha')).toMatchObject({ kind: 'pending' })
    await w.capabilities.settled()
    expect(w.calls.filter(call => call.startsWith('contribute:'))).toEqual([asked])
    expect(w.calls.filter(call => call.startsWith('warn:'))).toEqual([])
    expect(w.declaredNames()).toEqual(['probe.alpha'])
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
    w.calls.splice(0)
    await w.changed()
    expect(w.calls.filter(call => call.startsWith('contribute:'))).toEqual([])
    expect(w.activeLeases()).toBe(1)
  })
})

describe('when an outcome is not known', () => {
  it('a registration is asked again by the same operation, and no second lease is made', async () => {
    const w = world()
    await w.opened()
    w.hold([held('alpha')])
    w.answers.contribute.push('unknown')
    await w.changed()
    expect(w.declaredNames()).toEqual([])
    const asked = w.calls.filter(call => call.startsWith('contribute:'))
    await w.changed()
    const again = w.calls.filter(call => call.startsWith('contribute:'))
    expect(again).toHaveLength(2)
    expect(again[1]).toBe(asked[0])
    expect(w.activeLeases()).toBe(1)
    expect(w.declaredNames()).toEqual(['probe.alpha'])
  })

  it('a withdrawal is asked again for the same lease, and the declaration is not offered meanwhile', async () => {
    const w = world()
    w.hold([held('alpha')])
    await w.opened()
    w.take()
    w.hold([])
    w.answers.withdraw.push('unknown')
    await w.changed()
    expect(w.take().filter(call => call.startsWith('withdraw'))).toEqual([
      'withdraw:registration-1',
    ])
    expect(w.declaredNames()).toEqual([])
    await w.changed()
    expect(w.take()).toEqual(['withdraw:registration-1', 'adopt:0'])
    expect(w.activeLeases()).toBe(0)
  })

  it('an adoption that did not happen leaves a withdrawn declaration withdrawn', async () => {
    const w = world()
    w.hold([held('alpha'), held('beta')])
    await w.opened()
    w.hold([held('beta')])
    w.answers.adopt.push('unavailable')
    await w.changed()
    expect(w.declaredNames()).toEqual(['probe.beta'])
    w.take()
    w.hold([held('alpha'), held('beta')])
    await w.changed()
    expect(w.take()).toEqual(['contribute', 'adopt:2'])
    expect(w.activeLeases()).toBe(2)
  })

  it('held capabilities that cannot be read change nothing', async () => {
    const w = world()
    w.hold([held('alpha')])
    await w.opened()
    w.take()
    w.hold('unreadable')
    await w.changed()
    expect(w.take().filter(call => !call.startsWith('warn'))).toEqual([])
    expect(w.declaredNames()).toEqual(['probe.alpha'])
    expect(w.activeLeases()).toBe(1)
  })
})

describe('what the scope has no items for', () => {
  it('is found by halves: what fits is registered, only the rest is refused, and it is registered by itself once something else gave way', async () => {
    const w = world()
    w.roomFor(3)
    const all = ['alpha', 'beta', 'delta', 'gamma'].map(name => held(name))
    w.hold(all)
    expect(await w.opened()).toEqual({ kind: 'installed' })
    expect(w.declaredNames()).toEqual(['probe.alpha', 'probe.beta', 'probe.delta'])
    expect(w.capabilities.refused()).toEqual([
      { category: 'probe', name: 'gamma', reason: 'item-budget' },
    ])
    expect(await w.stateOf('gamma')).toMatchObject({ kind: 'refused', reason: 'item-budget' })
    const asked = w.calls.filter(call => call.startsWith('contribute:'))
    w.take()
    await w.changed()
    expect(asked).toContain(w.calls.find(call => call.startsWith('contribute:')))
    expect(w.take()).toEqual(['contribute'])
    w.hold(all.slice(1))
    await w.changed()
    expect(w.declaredNames()).toEqual(['probe.beta', 'probe.delta', 'probe.gamma'])
    expect(w.capabilities.refused()).toEqual([])
  })
})

describe('items of the scope', () => {
  it('are counted before they are asked for: what goes over is refused by name, and one that still fits after it is not', async () => {
    const w = world([], [TEMPLATE], { tools: { leases: 0, items: 1024 - 4 } })
    w.hold([held('alpha'), held('beta'), held('gamma')])
    await w.opened()
    expect(w.calls.filter(call => call.startsWith('contribute:'))).toHaveLength(1)
    expect(w.declaredNames()).toEqual(['probe.alpha', 'probe.beta'])
    expect(w.capabilities.refused()).toEqual([
      { category: 'probe', name: 'gamma', reason: 'item-budget' },
    ])
  })
})

describe('who waits to be told of a place', () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, at) => held(`n${String(at).padStart(3, '0')}`))

  it.each([
    [85, 34, false],
    [87, 34, true],
    [3, 119, true],
    [3, 34, false],
    [43, 34, true, 50],
  ])(
    'with %i of them beside %i tools waits for the reconciliation: %s',
    async (count, tools, waits, changes = 1) => {
      const w = world(scopeTools(tools))
      w.hold(many(count))
      await w.opened()
      for (let at = 0; at < changes; at += 1) w.capabilities.changed()
      const first = await Promise.race([
        w.capabilities.placed().then(() => 'placed'),
        w.capabilities.settled().then(() => 'settled'),
      ])
      expect(first).toBe(waits ? 'settled' : 'placed')
    },
  )

  describe('while others come quickly', () => {
    const last = { holdingRef: 'held-n094' }
    const turns = async (count: number) => {
      for (let at = 0; at < count; at += 1) await Promise.resolve()
    }
    const full = async (over: Partial<CategoryCapabilitiesOptions> = {}) => {
      const w = world(scopeTools(34), [TEMPLATE], over)
      w.hold(many(80))
      await w.opened()
      return w
    }
    type Full = Awaited<ReturnType<typeof full>>
    const comeTo = (w: Full, count: number, from = 80) => {
      w.hold(many(count))
      for (let at = from; at < count; at += 1) w.capabilities.changed()
    }
    /** The sources of the organization, with what happens as each is asked for. */
    const sourced = (asked: () => void) =>
      ({
        async readTarget() {
          asked()
          return { kind: 'found', projection: { ownerRevision: 1 } }
        },
        provisionMany: async () => ({ kind: 'committed', items: [{ status: 'ready' }] }),
      }) as never
    /** Whether the one asking had to read anything for its answer. */
    const waits = async (w: Full) => {
      w.asked()
      await w.capabilities.placed()
      return w.asked().length > 0
    }

    it.each([0, 1, 2, 4, 8, 16, 32, 64, 128, 256])(
      'the last of them is told, %i turns into the reconciliation that takes them up',
      async count => {
        const w = await full()
        comeTo(w, 95)
        await turns(count)
        await w.capabilities.placed()
        expect(w.capabilities.refusalOf(last)).toMatchObject({ reason: 'lease-budget' })
      },
    )

    it('the one that comes while the others are taken up is told too', async () => {
      const w = await full()
      comeTo(w, 94)
      await turns(8)
      comeTo(w, 95, 94)
      await w.capabilities.placed()
      expect(w.capabilities.refusalOf(last)).toMatchObject({ reason: 'lease-budget' })
    })

    it('those that came after a reconciliation read are still to come when it is done', async () => {
      let sourcing = () => {}
      const w = world(scopeTools(34), [TEMPLATE], {
        organizationTargets: sourced(() => sourcing()),
      })
      w.hold(many(10))
      await w.opened()
      sourcing = () => {
        sourcing = () => {}
        comeTo(w, 95, 11)
      }
      comeTo(w, 11, 10)
      while (w.declaredNames().length < 11) await new Promise(resolve => setImmediate(resolve))
      expect(w.declaredNames()).toHaveLength(11)
      await w.capabilities.placed()
      expect(w.capabilities.refusalOf(last)).toMatchObject({ reason: 'lease-budget' })
    })

    it('those of a reconciliation that could not read, or threw, are still to come, and are counted no more once one was taken up', async () => {
      const broken = { now: false }
      const organizationTargets = sourced(() => {
        if (broken.now) throw new Error('fixture: the sources threw')
      })
      const w = world(scopeTools(34), [TEMPLATE], { organizationTargets })
      w.hold(many(10))
      await w.opened()
      expect(await waits(w)).toBe(false)
      w.hold('unreadable')
      for (let at = 0; at < 90; at += 1) w.capabilities.changed()
      await w.capabilities.settled()
      expect(await waits(w)).toBe(true)
      w.hold(many(11))
      broken.now = true
      await w.changed()
      expect(await waits(w)).toBe(true)
      broken.now = false
      await w.changed()
      expect(w.declaredNames()).toHaveLength(11)
      expect(await waits(w)).toBe(false)
    })

    it('a process that registers none counts them no more either, and is told by what it declares', async () => {
      const w = world([], [TEMPLATE], { tools: { leases: 34, items: 0 } })
      w.hold(many(10))
      await w.capabilities.follow()
      for (let at = 0; at < 90; at += 1) w.capabilities.changed()
      await w.capabilities.settled()
      expect(await waits(w)).toBe(false)
      comeTo(w, 95, 10)
      await turns(8)
      await w.capabilities.placed()
      expect(w.capabilities.refusalOf(last)).toMatchObject({ reason: 'lease-budget' })
      w.hold(many(94))
      await w.changed()
      expect(await waits(w)).toBe(true)
    })

    it('none of them is known to be small: a few that nothing was registered of yet wait', async () => {
      const w = world(scopeTools(34), [TEMPLATE], { tools: { leases: 34, items: 183 } })
      await w.opened()
      for (let at = 0; at < 7; at += 1) w.capabilities.changed()
      expect(await waits(w)).toBe(true)
    })
  })

  it('waits while one is refused, so that the next one is told the same', async () => {
    const w = world()
    w.roomFor(1)
    w.hold(many(2))
    await w.opened()
    w.hold(many(3))
    await w.capabilities.placed()
    expect(w.capabilities.refusalOf({ holdingRef: 'held-n002' })).toMatchObject({
      reason: 'item-budget',
    })
  })
})

describe('an adoption that keeps failing', () => {
  const clocked = () => {
    let at = 0
    const w = world([], [TEMPLATE], { now: () => at })
    w.hold([held('alpha')])
    return {
      ...w,
      /** One more attempt, so much later, that ends so. */
      async again(ms: number, ended: string) {
        at += ms
        w.answers.adopt.push(ended)
        await w.changed()
      },
    }
  }

  it('for the same reason three times, each some seconds after the other, is told as refused, wakes who waits, and is in force at once when one succeeds', async () => {
    const w = clocked()
    w.answers.adopt.push('conflict')
    await w.opened()
    w.answers.adopt.push('conflict')
    const waiting = await w.stateOf('alpha')
    expect(waiting).toMatchObject({ kind: 'pending' })
    await w.capabilities.settled()
    await w.again(4999, 'conflict')
    await w.again(1, 'conflict')
    expect(w.capabilities.refusalOf({ category: 'probe', name: 'alpha' })).toBeUndefined()
    let woken = false
    void (waiting as { settled: Promise<void> }).settled.then(() => (woken = true))
    await w.again(5000, 'conflict')
    await vi.waitFor(() => expect(woken).toBe(true))
    expect(await w.stateOf('alpha')).toEqual({ kind: 'refused', reason: 'unadopted' })
    expect(w.capabilities.refusalOf({ holdingRef: 'held-alpha' })).toEqual({ reason: 'unadopted' })
    await w.changed()
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
    expect(w.capabilities.refusalOf({ holdingRef: 'held-alpha' })).toBeUndefined()
    expect(w.declaredNames()).toEqual(['probe.alpha'])
  })

  it.each([
    ['whose outcome is not known', ['unknown', 'unknown', 'unknown', 'unknown']],
    ['for one reason and then another', ['conflict', 'conflict', 'limited', 'limited']],
  ])('%s is still under way', async (_, ends) => {
    const w = clocked()
    await w.opened().catch(() => undefined)
    w.hold([held('alpha'), held('beta')])
    for (const ended of ends) await w.again(60_000, ended)
    w.answers.adopt.push(ends.at(-1)!)
    expect(await w.stateOf('beta')).toMatchObject({ kind: 'pending' })
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
  })

  it('is over once one succeeds: what comes after it is under way like any other', async () => {
    const w = clocked()
    w.answers.adopt.push('conflict')
    await w.opened()
    await w.again(5000, 'conflict')
    await w.again(5000, 'conflict')
    expect(await w.stateOf('alpha')).toEqual({ kind: 'refused', reason: 'unadopted' })
    await w.changed()
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
    w.hold([held('alpha'), held('beta')])
    w.answers.adopt.push('conflict')
    expect(await w.stateOf('beta')).toMatchObject({ kind: 'pending' })
  })

  it('because what is held cannot be made out wakes who waits as well', async () => {
    const w = clocked()
    w.answers.adopt.push('conflict')
    await w.opened()
    w.answers.adopt.push('conflict')
    const waiting = await w.stateOf('alpha')
    expect(waiting).toMatchObject({ kind: 'pending' })
    await w.capabilities.settled()
    let woken = false
    void (waiting as { settled: Promise<void> }).settled.then(() => (woken = true))
    w.hold('stopped')
    await w.again(5000, 'conflict')
    await w.again(5000, 'conflict')
    expect(woken).toBe(false)
    await w.again(5000, 'conflict')
    await vi.waitFor(() => expect(woken).toBe(true))
    expect(await w.stateOf('alpha')).toEqual({ kind: 'refused', reason: 'unadopted' })
  })

  it('while the store is away is still unreadable, however often', async () => {
    const w = clocked()
    await w.opened()
    w.hold('unreadable')
    for (let times = 0; times < 5; times += 1) await w.again(60_000, 'unknown')
    expect(await w.stateOf('alpha')).toEqual({ kind: 'unreadable' })
  })
})

describe('bounds', () => {
  it('what all of them declare stays within what one transaction takes: those beyond it are refused by name, the others stand', async () => {
    const w = world()
    const wide = (name: string): GovernedCategoryCapability => {
      const made = held(name)
      const [settings] = made.declaration.settings
      const [item] = settings!.items
      const items = Array.from({ length: 100 }, (_, at) => ({
        ...item!,
        id: `item-${String(at)}`,
        presentation: { ...item!.presentation, description: 'w'.repeat(1000) },
      }))
      return { ...made, declaration: { ...made.declaration, settings: [{ ...settings!, items }] } }
    }
    const all = Array.from({ length: 12 }, (_, at) => wide(`n${String(at).padStart(3, '0')}`))
    const fits = Math.floor(MAX_DECLARED_BYTES / JSON.stringify(all[0]!.declaration).length)
    expect(fits).toBeLessThan(all.length)
    w.hold(all)
    expect(await w.opened()).toEqual({ kind: 'installed' })
    expect(w.declaredNames()).toHaveLength(fits)
    expect(w.calls.filter(call => call.startsWith('contribute:')).length).toBeGreaterThan(2)
    expect(new Set(w.capabilities.refused().map(({ reason }) => reason))).toEqual(
      new Set(['item-budget']),
    )
    w.hold(all.slice(2))
    await w.changed()
    expect(w.declaredNames()).toHaveLength(Math.min(fits, all.length - 2))
  })

  it('a lease given back is taken by one that was refused for want of it, with nobody doing more', async () => {
    const w = world(scopeTools(MAX_SCOPE_LEASES - 1))
    w.hold([held('alpha'), held('beta')])
    await w.opened()
    expect(w.declaredNames()).toEqual(['probe.alpha'])
    w.hold([held('beta')])
    await w.changed()
    expect(w.declaredNames()).toEqual(['probe.beta'])
    expect(w.capabilities.refused()).toEqual([])
  })

  it('capabilities beyond the lease budget of the scope are refused by name, the others stand', async () => {
    const tools = Array.from({ length: MAX_SCOPE_LEASES - 1 }, (_, index) => ({
      contribution: {
        scope,
        contributorId: 'tools',
        generation: 'epoch-1',
        registrationId: `tool-${String(index)}`,
      },
      definition: {
        ownerId: 'tools',
        definitionId: `tool-${String(index)}`,
        version: '1',
        digest: 'b'.repeat(64),
      },
      selectedTargets: [],
    }))
    const w = world(tools)
    w.hold([held('alpha'), held('beta')])
    expect(await w.opened()).toEqual({ kind: 'installed' })
    expect(w.declaredNames()).toEqual(['probe.alpha'])
    expect(w.capabilities.refused()).toEqual([
      { category: 'probe', name: 'beta', reason: 'lease-budget' },
    ])
  })

  it('reconciliations of one tenant run one at a time, and changes that arrive meanwhile run once more', async () => {
    const w = world()
    await w.opened()
    w.take()
    w.hold([held('alpha')])
    w.capabilities.changed()
    w.capabilities.changed()
    w.capabilities.changed()
    await w.capabilities.settled()
    expect(w.overlapped()).toBe(false)
    expect(w.take()).toEqual(['contribute', 'adopt:1'])
  })

  it('after closing, a change reconciles nothing and nothing stays declared', async () => {
    const w = world()
    w.hold([held('alpha')])
    await w.opened()
    w.take()
    w.capabilities.close()
    w.hold([])
    await w.changed()
    expect(w.take()).toEqual([])
    expect(w.declaredNames()).toEqual([])
  })
})

describe('in a process that does not hold the tenant unit', () => {
  it('declares what the tenant holds and installs nothing: admission is judged where the session runs', async () => {
    const w = world()
    w.hold([held('alpha'), held('beta', { enabled: false }), held('gamma', { template: OTHER })])
    await w.capabilities.follow()
    expect(w.declaredNames()).toEqual(['probe.alpha'])
    // Registering and adopting are the holder's: this process asks the service for nothing.
    expect(w.take()).toEqual([])
    expect(w.activeLeases()).toBe(0)
    expect(w.selectedCount()).toBe(0)
  })

  it('follows a change: a holding that appears is declared, one that goes is taken back', async () => {
    const w = world()
    await w.capabilities.follow()
    expect(w.declaredNames()).toEqual([])
    w.hold([held('alpha'), held('beta')])
    await w.changed()
    expect(w.declaredNames()).toEqual(['probe.alpha', 'probe.beta'])
    w.hold([held('beta')])
    await w.changed()
    expect(w.declaredNames()).toEqual(['probe.beta'])
    expect(w.take()).toEqual([])
    expect(w.overlapped()).toBe(false)
  })

  it('resolves the definition of what it declared, as the holder does', async () => {
    const w = world()
    const alpha = held('alpha')
    w.hold([alpha])
    await w.capabilities.follow()
    const { ownerId, definitionId, version } = alpha.declaration.reference
    expect(await w.capabilities.definitions.resolve({ ownerId, definitionId, version })).toEqual({
      kind: 'definition',
      declaration: alpha.declaration,
    })
  })

  it('holdings it cannot read leave what it declared standing, and say so', async () => {
    const w = world()
    w.hold([held('alpha')])
    await w.capabilities.follow()
    w.hold('unreadable')
    await w.changed()
    expect(w.declaredNames()).toEqual(['probe.alpha'])
    expect(w.take()).toEqual(['warn:the held capabilities of gated categories could not be read'])
  })

  it('closed while it was reading the holdings, it declares nothing when the read comes back', async () => {
    const w = world()
    w.hold([held('alpha')])
    w.whenReading(() => w.capabilities.close())
    await w.capabilities.follow()
    expect(w.declaredNames()).toEqual([])
  })

  it('one that the scope has no place for is refused here too, by the same order as where it is registered', async () => {
    const tools = { leases: MAX_SCOPE_LEASES - 1, items: 0 }
    const w = world([], [TEMPLATE], { tools })
    w.hold([held('beta'), held('alpha')])
    await w.capabilities.follow()
    expect(w.declaredNames()).toEqual(['probe.alpha'])
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
    expect(await w.stateOf('beta')).toEqual({
      kind: 'refused',
      reason: 'lease-budget',
      room: { taken: 1, by: ['probe'] },
    })
    w.hold([held('beta')])
    await w.changed()
    expect(await w.stateOf('beta')).toEqual({ kind: 'registered' })
  })

  it('asked to follow after it closed, it declares nothing', async () => {
    const w = world()
    w.hold([held('alpha')])
    w.capabilities.close()
    await w.capabilities.follow()
    expect(w.declaredNames()).toEqual([])
  })

  it('declares nothing after it closed', async () => {
    const w = world()
    w.hold([held('alpha')])
    await w.capabilities.follow()
    w.capabilities.close()
    expect(w.declaredNames()).toEqual([])
    await w.changed()
    expect(w.declaredNames()).toEqual([])
  })
})

const scopeTools = (count: number): GovernanceCollectionMember[] =>
  Array.from({ length: count }, (_, index) => ({
    contribution: {
      scope,
      contributorId: 'tools',
      generation: 'epoch-1',
      registrationId: `tool-${String(index)}`,
    },
    definition: {
      ownerId: 'tools',
      definitionId: `tool-${String(index)}`,
      version: '1',
      digest: 'b'.repeat(64),
    },
    selectedTargets: [],
  }))

describe('the state of one capability, read from its own holding', () => {
  const many = Array.from({ length: 40 }, (_, index) => held(`n${String(index)}`))
  const heldAt =
    (holds: readonly GovernedCategoryCapability[]) =>
    async ({ category, name }: Readonly<{ category: string; name: string }>) =>
      holds.find(
        each =>
          each.publication.reference.category === category &&
          each.publication.reference.name === name,
      )?.target as SettingsTarget & { kind: 'asset' }

  it('reads that holding alone, however many the tenant holds', async () => {
    const holds = [...many, held('alpha')]
    const w = world([], [TEMPLATE], { heldAt: heldAt(holds) })
    w.hold(holds)
    await w.opened()
    w.asked()
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
    expect(await w.stateOf('ghost')).toEqual({ kind: 'not-held' })
    expect(w.asked()).toEqual([[{ kind: 'asset', holdingRef: 'held-alpha', scopeRef: TENANT }]])
  })

  it('a capability refused for the lease budget is judged among the set it was refused in', async () => {
    const holds = [held('alpha'), held('beta')]
    const w = world(scopeTools(MAX_SCOPE_LEASES - 1), [TEMPLATE], { heldAt: heldAt(holds) })
    w.hold(holds)
    await w.opened()
    w.asked()
    expect(await w.stateOf('beta')).toMatchObject({ kind: 'refused', reason: 'lease-budget' })
    expect(w.asked()).toEqual([[{ kind: 'asset', holdingRef: 'held-beta', scopeRef: TENANT }], []])
  })
})

// Asked about one capability, governance answers from what the tenant holds at that moment, never from which events reached it.
describe('the state of the declaration of one capability', () => {
  it('is not held when the tenant holds no enabled capability of that name under a gated category', async () => {
    const w = world()
    w.hold([held('beta', { enabled: false }), held('gamma', { template: OTHER })])
    await w.opened()
    expect(await w.stateOf('alpha')).toEqual({ kind: 'not-held' })
    expect(await w.stateOf('beta')).toEqual({ kind: 'not-held' })
    expect(await w.stateOf('gamma')).toEqual({ kind: 'not-held' })
  })

  it('is registered once it is adopted and declared', async () => {
    const w = world()
    w.hold([held('alpha')])
    await w.opened()
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
  })

  it('is pending for a holding no change event told of yet, and asking starts the reconciliation', async () => {
    const w = world()
    await w.opened()
    w.hold([held('alpha')])
    expect(await w.stateOf('alpha')).toMatchObject({ kind: 'pending' })
    await w.capabilities.settled()
    expect(w.declaredNames()).toEqual(['probe.alpha'])
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
  })

  // #2419: whoever waits on a pending declaration is woken when it is pending no longer, not at its next check.
  const settledOf = async (w: ReturnType<typeof world>, name: string) => {
    const state = await w.stateOf(name)
    if (state.kind !== 'pending' || state.settled === undefined)
      throw new Error(`expected a pending state with a wake, got ${state.kind}`)
    let done = false
    void state.settled.then(() => (done = true))
    return { settled: state.settled, done: () => done }
  }

  it('gives a wake with a pending state, settled once the reconciliation registered the capability', async () => {
    const w = world()
    await w.opened()
    w.hold([held('alpha')])
    const wake = await settledOf(w, 'alpha')
    expect(wake.done()).toBe(false)
    await wake.settled
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
  })

  it('gives the same wake to every question about one pending capability', async () => {
    const w = world()
    await w.opened()
    w.hold([held('alpha')])
    const [first, second] = await Promise.all([w.stateOf('alpha'), w.stateOf('alpha')])
    if (first.kind !== 'pending' || second.kind !== 'pending') throw new Error('expected pending')
    expect(first.settled).toBeInstanceOf(Promise)
    expect(second.settled).toBe(first.settled)
  })

  it('keeps the wake while a reconciliation leaves the capability pending: its registration is still not known', async () => {
    const w = world()
    await w.opened()
    w.hold([held('alpha')])
    w.answers.contribute.push('unknown')
    const wake = await settledOf(w, 'alpha')
    await w.capabilities.settled()
    expect(await w.stateOf('alpha')).toMatchObject({ kind: 'pending' })
    expect(wake.done()).toBe(false)
    await w.capabilities.settled()
    await wake.settled
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
  })

  it('settles the wake when the capability is refused or held no longer, and when the tenant closes', async () => {
    const refusedWorld = world(scopeTools(MAX_SCOPE_LEASES - 1))
    refusedWorld.hold([held('alpha'), held('beta')])
    await refusedWorld.opened()
    refusedWorld.hold([held('beta'), held('gamma')])
    const refused = await settledOf(refusedWorld, 'gamma')
    await refused.settled
    expect((await refusedWorld.stateOf('gamma')).kind).not.toBe('pending')

    const gone = world()
    await gone.opened()
    gone.hold([held('alpha')])
    const left = await settledOf(gone, 'alpha')
    gone.hold([])
    await left.settled
    expect(await gone.stateOf('alpha')).toEqual({ kind: 'not-held' })

    const closing = world()
    closing.hold([held('alpha')])
    const waiting = await settledOf(closing, 'alpha')
    expect(waiting.done()).toBe(false)
    closing.capabilities.close()
    await waiting.settled
  })

  it('is pending while the reconciliation that registers it runs', async () => {
    const w = world()
    await w.opened()
    w.hold([held('alpha')])
    w.capabilities.changed()
    expect(await w.stateOf('alpha')).toMatchObject({ kind: 'pending' })
    await w.capabilities.settled()
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
  })

  it('is refused for want of a lease, and the warning names the capability and the budget', async () => {
    const w = world(scopeTools(MAX_SCOPE_LEASES - 1))
    w.hold([held('alpha'), held('beta')])
    await w.opened()
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
    expect(await w.stateOf('beta')).toMatchObject({ kind: 'refused', reason: 'lease-budget' })
    expect(w.take().filter(call => call.startsWith('warn:'))).toEqual([
      `warn:the gated capability probe/beta is not registered: the ${String(MAX_SCOPE_LEASES)} leases of the scope are all taken`,
    ])
  })

  it('a refusal is warned of once, not at every reconciliation that leaves it standing', async () => {
    const w = world(scopeTools(MAX_SCOPE_LEASES - 1))
    w.hold([held('alpha'), held('beta')])
    await w.opened()
    w.take()
    await w.changed()
    expect(w.take().filter(call => call.startsWith('warn:'))).toEqual([])
  })

  it('a refusal stands no longer than the holdings it was judged on: a lease another holding gave back is asked for', async () => {
    const w = world(scopeTools(MAX_SCOPE_LEASES - 1))
    w.hold([held('alpha'), held('beta')])
    await w.opened()
    w.hold([held('beta')])
    expect(await w.stateOf('beta')).toMatchObject({ kind: 'pending' })
    await w.capabilities.settled()
    expect(await w.stateOf('beta')).toEqual({ kind: 'registered' })
  })

  it('is refused when its registration was refused', async () => {
    const w = world()
    w.sourcesUnreadable()
    w.hold([held('alpha')])
    await w.opened()
    expect(await w.stateOf('alpha')).toEqual({ kind: 'refused', reason: 'registration' })
  })

  it('is pending when its adoption did not happen, and asking tries the adoption again', async () => {
    const w = world()
    w.hold([held('alpha')])
    w.answers.adopt.push('conflict')
    expect(await w.opened()).toMatchObject({ kind: 'unavailable', phase: 'adopt' })
    expect(await w.stateOf('alpha')).toMatchObject({ kind: 'pending' })
    await w.capabilities.settled()
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
  })

  it('is unreadable when what the tenant holds cannot be read now', async () => {
    const w = world()
    w.hold([held('alpha')])
    await w.opened()
    w.hold('unreadable')
    expect(await w.stateOf('alpha')).toEqual({ kind: 'unreadable' })
  })

  it('is unreadable after closing: the instance that answers for the tenant is another one by then', async () => {
    const w = world()
    w.hold([held('alpha')])
    await w.opened()
    w.capabilities.close()
    expect(await w.stateOf('alpha')).toEqual({ kind: 'unreadable' })
  })

  it('is unsupported where the deployment has no read of held capabilities at all', async () => {
    const w = world([], [TEMPLATE], { read: undefined })
    await w.opened()
    expect(await w.stateOf('alpha')).toEqual({ kind: 'unsupported' })
  })

  it('in a process that does not hold the tenant unit, is registered once declared and pending before', async () => {
    const w = world()
    await w.capabilities.follow()
    w.hold([held('alpha')])
    expect(await w.stateOf('alpha')).toMatchObject({ kind: 'pending' })
    await w.capabilities.settled()
    expect(await w.stateOf('alpha')).toEqual({ kind: 'registered' })
    expect(await w.stateOf('beta')).toEqual({ kind: 'not-held' })
  })

  // An Agent asks again at its own pace, which may be faster than one reconciliation takes.
  it.each([
    ['registered', 2, { kind: 'registered' }],
    ['refused', 1, { kind: 'refused', reason: 'lease-budget' }],
  ] as const)(
    'asked over and over without waiting, a pending one comes to %s, and the askings do not keep the reconciliation running',
    async (_end, free, end) => {
      const w = world(scopeTools(MAX_SCOPE_LEASES - free))
      await w.opened()
      w.take()
      w.adoptionTakes(8)
      w.hold([held('alpha'), held('beta')])
      const seen: string[] = []
      for (let asked = 0; asked < 200 && seen.at(-1) !== end.kind; asked++)
        seen.push((await w.stateOf('beta')).kind)
      expect(seen.at(-1)).toBe(end.kind)
      expect(new Set(seen.slice(0, -1))).toEqual(new Set(['pending']))
      expect(await w.stateOf('beta')).toMatchObject(end)
      await w.capabilities.settled()
      const adoptions = w.take().filter(call => call.startsWith('adopt:')).length
      for (let asked = 0; asked < 20; asked++) await w.stateOf('beta')
      await w.capabilities.settled()
      expect(w.take().filter(call => !call.startsWith('warn:'))).toMatchObject([])
      expect(adoptions).toBeLessThanOrEqual(3)
    },
  )

  it('every state is one of the six, whatever was held, changed and asked in whatever order', async () => {
    const kinds = new Set([
      'registered',
      'pending',
      'refused',
      'not-held',
      'unreadable',
      'unsupported',
    ])
    const names = ['alpha', 'beta', 'gamma']
    let seed = 20261218
    const next = (below: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % below
    }
    for (let run = 0; run < 40; run++) {
      const w = world(scopeTools(MAX_SCOPE_LEASES - 2))
      await w.opened()
      for (let step = 0; step < 12; step++) {
        const action = next(4)
        if (action === 0) w.hold(names.filter(() => next(2) === 1).map(name => held(name)))
        else if (action === 1) w.capabilities.changed()
        else if (action === 2) await w.capabilities.settled()
        else expect(kinds.has((await w.stateOf(names[next(3)]!)).kind)).toBe(true)
      }
      // Once nothing is in flight and nothing changes, no capability stays pending: every wait ends.
      const last = names.filter(() => next(2) === 1)
      w.hold(last.map(name => held(name)))
      for (const name of names) {
        let state = await w.stateOf(name)
        for (let asked = 0; asked < 4 && state.kind === 'pending'; asked++) {
          await w.capabilities.settled()
          state = await w.stateOf(name)
        }
        expect(state.kind, `${name} in run ${String(run)}`).toBe(
          !last.includes(name)
            ? 'not-held'
            : last.toSorted().indexOf(name) < 2
              ? 'registered'
              : 'refused',
        )
      }
    }
  })
})

describe('more held capabilities than the scope has leases', () => {
  it('are read all the same: those beyond the budget are refused by name, the others registered', async () => {
    const w = world()
    const all = Array.from({ length: MAX_SCOPE_LEASES + 1 }, (_, index) =>
      held(`n${String(index).padStart(3, '0')}`),
    )
    w.hold(all)
    expect(await w.opened()).toEqual({ kind: 'installed' })
    expect(w.declaredNames()).toHaveLength(MAX_SCOPE_LEASES)
    expect(w.capabilities.refused()).toEqual([
      { category: 'probe', name: `n${String(MAX_SCOPE_LEASES)}`, reason: 'lease-budget' },
    ])
  })

  it.each([
    [40, 1],
    [64, 1],
    [65, 2],
    [300, 5],
  ])(
    '%i of them are read in %i pages, and what is governed is never more than the leases',
    async (count, pages) => {
      const w = world(scopeTools(34))
      w.hold(Array.from({ length: count }, (_, at) => held(`n${String(at).padStart(3, '0')}`)))
      expect(await w.opened()).toEqual({ kind: 'installed' })
      expect(w.asked()).toHaveLength(pages)
      const registered = Math.min(count, MAX_SCOPE_LEASES - 34)
      expect(w.declaredNames()).toHaveLength(registered)
      expect(w.capabilities.targets()).toHaveLength(registered)
    },
  )

  it('only the gated categories are read', async () => {
    const w = world([], [OTHER])
    w.hold([held('alpha'), held('gamma', { registrar: OTHER })])
    await w.opened()
    expect(w.declaredNames()).toEqual(['other.gamma'])
  })
})
