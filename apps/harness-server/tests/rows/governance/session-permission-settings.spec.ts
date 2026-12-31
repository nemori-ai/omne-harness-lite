import { expect, it } from 'vitest'
import { canonicalText } from '@omne-harness/authorization'
import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import { organizationCodec, tenantCodec } from '@omne-harness/legal-identity'
import type { SettingsBasis } from '@omne-harness/settings'
import { canonicalDigest } from '@omne-harness/tool'
import { declaration } from '../../../../../packages/governance/governance-local/tests/definition-fixture.ts'
import { scope } from '../../../../../packages/governance/governance-local/tests/operation-world.ts'
import {
  declarationTarget,
  releasedDeclaration,
  type PermissionDeclaration,
} from '../../../src/entry/permission-declarations.ts'
import { loadProductionRelease, TOOL_RELEASE_TENANT } from '../../../src/entry/tool-release.ts'
import { organizationSettingsSource } from '../../../src/rows/governance/organization-settings.ts'
import { createPermissionReadMapping } from '../../../src/rows/governance/permission-read-mapping.ts'
import {
  createSessionPermissionSettingsResolver,
  mappedDefinition,
  type SessionPermissionMappedSource,
  type SessionPermissionSettingsInput,
} from '../../../src/rows/governance/session-permission-settings.ts'
import { okOf } from '../../entry/support.ts'

const bundle = declaration()
const permission = bundle.permissions[0]!
const definition = bundle.settings[0]!
const HOLDING = 'harness.preinstalled.tool.Shell'

const entryOf = (over: Partial<PermissionDeclaration> = {}): PermissionDeclaration => ({
  asset: { category: 'tool', name: 'Shell' },
  definition: null,
  governance: { declaration: bundle, interpretations: [] } as never,
  holdingRef: HOLDING,
  tenantRef: null,
  ...over,
})
const own = declarationTarget(entryOf(), scope.tenantRef)
const elsewhere = { ...own, holdingRef: 'another-holding' } as typeof own
const source = {
  domain: { scope: { kind: 'system' as const }, transactionDomain: 'organization-settings' },
  target: {
    kind: 'independent' as const,
    providerId: definition.providerId,
    definitionId: definition.definitionId,
    scopeRef: 'org_00000000000000000000000001',
  },
}

const AXES = {
  tenant: ['ours', 'not a tenant'],
  permission: ['mapped', 'unmapped'],
  route: ['there', 'missing', 'broken'],
  declared: [
    'once',
    'twice for one holding',
    'by no entry',
    'with other content under its reference',
    'by two holdings',
    'by an entry of another tenant',
  ],
  views: ['own', 'own and elsewhere', 'elsewhere', 'none', 'wrong digest', 'wrong tenant'],
  settings: ['complete', 'partial', 'unreadable'],
} as const
type World = { readonly [K in keyof typeof AXES]: (typeof AXES)[K][number] }

const WORLDS = Object.entries(AXES).reduce<Partial<World>[]>(
  (worlds, [axis, values]) =>
    worlds.flatMap(world =>
      (values as readonly string[]).map(value => ({ ...world, [axis]: value })),
    ),
  [{}],
) as World[]

function declaredIn(world: World): readonly PermissionDeclaration[] {
  switch (world.declared) {
    case 'once':
      return [entryOf()]
    case 'twice for one holding':
      return [entryOf(), entryOf({ definition: { owner: 'tool', name: 'Shell' } as never })]
    case 'by no entry':
      return []
    case 'with other content under its reference':
      return [
        entryOf({
          governance: {
            declaration: { ...bundle, settings: [{ ...definition, version: 'changed' }] },
            interpretations: [],
          } as never,
        }),
      ]
    case 'by two holdings':
      return [entryOf(), entryOf({ holdingRef: 'another-holding' })]
    case 'by an entry of another tenant':
      return [entryOf({ tenantRef: 'another-tenant' })]
  }
}

function viewsIn(world: World): SettingsBasis['views'] {
  const view = (target: typeof own, digest = canonicalDigest(definition).slice(7)) => ({
    target,
    enabled: true,
    definition,
    definitionRef: {
      providerId: definition.providerId,
      definitionId: definition.definitionId,
      version: definition.version,
      digest,
    },
    sources: [],
    grants: [],
    state: { revision: 0, sources: [] },
  })
  switch (world.views) {
    case 'own':
      return [view(own)]
    case 'own and elsewhere':
      return [view(own), view(elsewhere)]
    case 'elsewhere':
      return [view(elsewhere)]
    case 'none':
      return []
    case 'wrong digest':
      return [view(own, '0'.repeat(64))]
    case 'wrong tenant':
      return [view({ ...own, scopeRef: 'another-tenant' })]
  }
}

function questionIn(world: World): SessionPermissionSettingsInput {
  return {
    scope: world.tenant === 'ours' ? scope : { ...scope, tenantRef: 'nobody' },
    declaration: bundle,
    permission: world.permission === 'mapped' ? permission : { ...permission, settings: null },
  }
}

const routeIn = (world: World) => async () => {
  if (world.route === 'broken') throw new Error('the organization source is gone')
  return world.route === 'missing' ? undefined : source
}

/** How the target was found before: in the whole view of the Settings of the tenant, where exactly one had to carry the definition. */
async function foundInSettings(world: World): Promise<SessionPermissionMappedSource | undefined> {
  const { scope: asked, ...input } = questionIn(world)
  const wanted = mappedDefinition(input)
  if (wanted === undefined || !tenantCodec.parse(asked.tenantRef).ok) return undefined
  if (world.settings !== 'complete') return undefined
  const ref = { ...viewsIn({ ...world, views: 'own' })[0]!.definitionRef }
  const found = viewsIn(world).filter(
    view =>
      view.target.scopeRef === asked.tenantRef &&
      canonicalText(view.definitionRef) === canonicalText(ref) &&
      canonicalText(view.definition) === canonicalText(wanted),
  )
  if (found.length !== 1) return undefined
  const route = await routeIn(world)().catch(() => undefined)
  return route && { kind: 'mapped', target: found[0]!.target, source: route }
}

const resolveIn = (world: World) =>
  createSessionPermissionSettingsResolver({
    declarations: () => declaredIn(world),
    organizationSource: routeIn(world),
  })(questionIn(world))

it('in every world answers the target of the one declaration, or nothing where the declaration, the tenant or the organization is not there', async () => {
  expect(WORLDS).toHaveLength(1296)
  for (const world of WORLDS) {
    const answers =
      world.tenant === 'ours' &&
      world.permission === 'mapped' &&
      world.route === 'there' &&
      (world.declared === 'once' || world.declared === 'twice for one holding')
    expect(await resolveIn(world), JSON.stringify(world)).toEqual(
      answers ? { kind: 'mapped', target: own, source } : undefined,
    )
  }
})

it('differs from the search in the Settings only where that search went wrong, and never answers what it had to refuse', async () => {
  const differing = new Set<string>()
  for (const world of WORLDS) {
    const [now, before] = [await resolveIn(world), await foundInSettings(world)]
    if (canonicalText(now ?? null) === canonicalText(before ?? null)) continue
    // Where nothing single declares it, only the search answered: nothing the judging reads stands behind that.
    const undeclared = world.declared !== 'once' && world.declared !== 'twice for one holding'
    differing.add(
      undeclared ? `now refused: ${world.declared}` : `${world.settings}: ${world.views}`,
    )
    if (undeclared) expect(now, JSON.stringify(world)).toBeUndefined()
    else expect([world.tenant, world.permission, world.route]).toEqual(['ours', 'mapped', 'there'])
  }
  expect([...differing].sort()).toEqual(
    [
      ...AXES.declared.slice(2).map(declared => `now refused: ${declared}`),
      ...AXES.views.slice(1).map(views => `complete: ${views}`),
      ...['partial', 'unreadable'].flatMap(settings =>
        AXES.views.map(views => `${settings}: ${views}`),
      ),
    ].sort(),
  )
})

it('writes where the judging reads: for every gate of the release both sides name the same target and organization source', async () => {
  const release = await loadProductionRelease()
  if (release.kind !== 'trusted') throw new Error('Production release unavailable')
  const declarations = release.manifest.entries.map(releasedDeclaration)
  const tenant = tenantCodec.encode(TOOL_RELEASE_TENANT)
  if (!tenant.ok || !organizationCodec.encode(TOOL_RELEASE_TENANT.organization).ok)
    throw new Error('the tenant of the release does not encode')
  const here = { ...scope, tenantRef: tenant.value }
  const { issuer } = inProcessPrincipalAuthority()
  const actor = okOf(issuer.issueSystem({ component: 'sessionWorkPrincipals' }), 'actor')
  const work = { owner: 'session', work: 'a-session' } as const
  const principal = okOf(
    issuer.issueActingForTenant({ actor, tenant: TOOL_RELEASE_TENANT, work }),
    'work',
  )
  const reads = createPermissionReadMapping({ scope: here, declarations: () => declarations })
  const writes = createSessionPermissionSettingsResolver({
    declarations: () => declarations,
    organizationSource: async input => organizationSettingsSource(input),
  })
  let compared = 0
  for (const entry of declarations)
    for (const { binding, definition: gated } of entry.governance.interpretations) {
      if (binding.action !== 'invoke' || gated.settings === null) continue
      const read = await reads({
        principal,
        tenant: TOOL_RELEASE_TENANT,
        operation: { owner: 'agent', operationId: 'action' },
        capability: entry.asset,
        definition: entry.definition!,
        effectiveArguments: '{}',
        gate: { id: binding.enforcementKey.replace(/^tool\./u, ''), title: 'gate', default: 'ask' },
        origin: { kind: 'session-reading', execution: null },
      })
      const written = await writes({
        scope: here,
        declaration: entry.governance.declaration,
        permission: gated,
      })
      const name = `${entry.asset.name} ${binding.enforcementKey}`
      expect(read, name).toBeDefined()
      expect(canonicalText(written ?? null), name).toBe(
        canonicalText({ kind: 'mapped', target: read!.target, source: read!.source }),
      )
      compared += 1
    }
  expect(compared).toBeGreaterThan(20)
})
