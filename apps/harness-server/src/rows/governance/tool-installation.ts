import { standingPrincipalRef, type ActingForTenantPrincipal } from '@omne-harness/identity'
import { access, organizationCodec } from '@omne-harness/legal-identity'
import type {
  AssetsLocal,
  AssetsReleaseItem,
  AssetsReleaseItemOutcome,
} from '@omne-harness/assets-local'
import type {
  createStandaloneSettingsOwner,
  StandaloneProvisionItem,
} from '@omne-harness/settings-local'
import type {
  GovernanceCatalogPage,
  GovernanceContributions,
  GovernanceScope,
} from '@omne-harness/governance-contract'
import {
  createGovernanceCollection,
  type GovernanceAdmissionGrant,
  type GovernanceCollectionMember,
} from '@omne-harness/governance-local'
import { canonicalDigest } from '@omne-harness/tool'
import type { ToolRelease } from '../../entry/tool-release.ts'
import { TOOL_GOVERNANCE_OWNER } from '../../entry/tool-permission-release.ts'
import { recognised } from './release-asset-installation.ts'
import { toolAssetPublication } from './tool-assets.ts'
import { toolAssetItem, toolAssetTarget } from './tool-installation-assets.ts'
import { toolOrganizationSourceItem } from './tool-installation-source.ts'
import { withdrawDroppedTools } from './tool-withdrawal.ts'
import {
  reconcileToolSettings,
  type GovernedToolSettings,
  type ReleaseSettingsMaintenance,
} from './tool-settings-rebase.ts'

type TrustedRelease = Extract<ToolRelease, { kind: 'trusted' }>
export type GovernanceService = GovernanceContributions<
  ActingForTenantPrincipal,
  ActingForTenantPrincipal,
  ActingForTenantPrincipal
>
type Options = Readonly<{
  principal: ActingForTenantPrincipal
  scope: GovernanceScope
  epoch: string
  release: TrustedRelease
  service: GovernanceService
  assets: AssetsLocal
  organizationTargets: ReturnType<typeof createStandaloneSettingsOwner>
  releaseSettings: ReleaseSettingsMaintenance
  warn(message: string): void
  /** True once the installation is to stop: no step after the current one is taken up. */
  halted?: (() => boolean) | undefined
  /** Adopts the whole collection of the scope; absent, the release tools are the whole collection. */
  adoptCollection?(tools: readonly GovernanceCollectionMember[]): Promise<ToolInstallationResult>
  /** Release assets of other categories installed in the same single Assets batch. */
  extraAssetItems?: readonly AssetsReleaseItem[]
  /** In the same batch while they install; one that does not is said and left for the next opening. */
  optionalAssetItems?: readonly AssetsReleaseItem[]
}>
export type ToolInstallationResult =
  | Readonly<{ kind: 'installed' }>
  | Readonly<{
      kind: 'unavailable'
      phase:
        | 'identity'
        | 'withdraw'
        | 'catalog'
        | 'assets'
        | 'source'
        | 'contribute'
        | 'adopt'
        | 'stopped'
      /** What was wrong there, in closed words: nothing a store or a peer wrote. */
      reason?: string
    }>

export function toolInstallationGrants(
  input: Pick<Options, 'principal' | 'scope' | 'release'> & {
    owners?: Extract<GovernanceAdmissionGrant, { action: 'contribute' }>['owners']
  },
): readonly GovernanceAdmissionGrant[] {
  const grant = {
    principalRef: standingPrincipalRef(input.principal),
    scope: input.scope,
    required: [],
  }
  return [
    {
      ...grant,
      action: 'contribute',
      owners: [
        {
          ownerId: TOOL_GOVERNANCE_OWNER,
          enforcementBindings: input.release.manifest.entries.flatMap(
            entry => entry.governance.declaration.enforcementBindings,
          ),
        },
        ...(input.owners ?? []),
      ],
    },
    { ...grant, action: 'adopt' },
    { ...grant, action: 'withdraw' },
    { ...grant, action: 'catalog-management' },
  ]
}

type Adopting = Pick<Options, 'principal' | 'scope' | 'epoch' | 'service'>

async function catalog(input: Adopting) {
  const result = await input.service.readCatalog(access(input.principal, input.principal.tenant), {
    scope: input.scope,
    mode: 'management',
    targets: [],
    cursor: null,
    limit: 100,
  })
  return result.kind === 'page' && result.completeness === 'complete' && result.nextCursor === null
    ? result
    : undefined
}

function matchesContributions(
  page: GovernanceCatalogPage,
  members: readonly GovernanceCollectionMember[],
): boolean {
  const actual = page.items
    .flatMap(item =>
      item.contributions.map(value =>
        canonicalDigest([value.contribution, item.declaration.reference, value.state]),
      ),
    )
    .sort()
  const expected = members
    .map(member => canonicalDigest([member.contribution, member.definition, 'active']))
    .sort()
  return canonicalDigest(actual) === canonicalDigest(expected)
}

function alreadySelected(
  page: GovernanceCatalogPage,
  members: readonly GovernanceCollectionMember[],
): boolean {
  const definitions = members.map(member => canonicalDigest(member.definition)).sort()
  if (
    canonicalDigest(definitions) !==
    canonicalDigest(page.snapshot.selectedDefinitions.map(canonicalDigest).sort())
  )
    return false
  return members.every(member => {
    const item = page.items.find(
      item => canonicalDigest(item.declaration.reference) === canonicalDigest(member.definition),
    )
    return (
      item !== undefined &&
      canonicalDigest(item.selectedTargets) === canonicalDigest(member.selectedTargets) &&
      (member.selectedTargets.length === 0 || item.availability === 'available')
    )
  })
}

export async function adoptMembers(
  input: Adopting,
  members: readonly GovernanceCollectionMember[],
): Promise<ToolInstallationResult> {
  const current = await catalog(input)
  if (current === undefined || !matchesContributions(current, members))
    return { kind: 'unavailable', phase: 'catalog' }
  if (alreadySelected(current, members)) return { kind: 'installed' }
  const command = {
    scope: input.scope,
    expectedAdoptionRevision: current.snapshot.adoptionRevision,
    expectedDeclarationRevision: current.snapshot.declarationRevision,
    collection: createGovernanceCollection({
      scope: input.scope,
      declarationRevision: current.snapshot.declarationRevision,
      complete: [...members],
    }),
    complete: members.map(({ contribution, selectedTargets }) => ({
      contribution,
      selectedTargets: [...selectedTargets],
    })),
  }
  const result = await input.service.adopt(access(input.principal, input.principal.tenant), {
    ...command,
    operationId: canonicalDigest({ epoch: input.epoch, command }),
  })
  return result.kind === 'adopted' ? { kind: 'installed' } : { kind: 'unavailable', phase: 'adopt' }
}

type Entry = TrustedRelease['manifest']['entries'][number]
type Unavailable = Extract<ToolInstallationResult, { kind: 'unavailable' }>
type Prepared = Readonly<{
  kind: 'prepared'
  entry: Entry
  selectedTargets: GovernanceCollectionMember['selectedTargets']
  settings: GovernedToolSettings | undefined
}>

type SourcePlan =
  | Readonly<{
      kind: 'ready'
      items: readonly Readonly<{ entry: Entry; item: StandaloneProvisionItem }>[]
    }>
  | Readonly<{ kind: 'invalid' }>

/** The asset and the settings source of one tool, ready for its declaration to be registered. */
function planSources(entries: readonly Entry[], organizationId: string): SourcePlan {
  const items: { entry: Entry; item: StandaloneProvisionItem }[] = []
  for (const entry of entries) {
    const declaration = entry.governance.declaration
    const configurable = declaration.permissions.some(permission => permission.settings !== null)
    const definition = declaration.settings[0]
    if (definition === undefined) {
      if (configurable || declaration.settings.length !== 0) return { kind: 'invalid' }
      continue
    }
    if (declaration.settings.length !== 1) return { kind: 'invalid' }
    items.push({
      entry,
      item: toolOrganizationSourceItem({ organizationId, definition }),
    })
  }
  return { kind: 'ready', items }
}

type Contributed = Awaited<ReturnType<GovernanceService['contribute']>>
type Refused = Exclude<Contributed, { kind: 'registered' }>

function refusalOf(result: Refused, named: string | undefined): string {
  const closed = 'reason' in result ? result.reason : 'resource' in result ? result.resource : null
  return `${result.kind}${closed === null ? '' : `: ${String(closed)}`}${named === undefined ? '' : `, at ${named}`}`
}

/** Every declaration of the release in one contribution: each gets its lease, or none does and the answer is why. */
async function registerPrepared(
  input: Options,
  prepared: readonly Prepared[],
): Promise<GovernanceCollectionMember[] | string> {
  if (prepared.length === 0) return []
  const command = {
    scope: input.scope,
    contributorId: TOOL_GOVERNANCE_OWNER,
    generation: input.epoch,
    declarations: prepared.map(({ entry }) => entry.governance.declaration),
  }
  const result = await input.service.contribute(access(input.principal, input.principal.tenant), {
    ...command,
    operationId: canonicalDigest(command),
  })
  if (result.kind !== 'registered') {
    const member = 'member' in result ? result.member : undefined
    const named = member === undefined ? undefined : prepared[member]?.entry.asset.name
    if (named !== undefined)
      input.warn(`the governance declaration of the tool ${named} was refused: ${result.kind}`)
    return refusalOf(result, named)
  }
  const leases = result.contributions
  if (leases.length !== prepared.length)
    return `${String(leases.length)} leases for ${String(prepared.length)} declarations`
  const idle = leases.findIndex(lease => lease.state !== 'active')
  if (idle >= 0) return `the lease of ${prepared[idle]!.entry.asset.name} is ${leases[idle]!.state}`
  return prepared.map(({ entry, selectedTargets }, at) => ({
    contribution: leases[at]!.contribution,
    definition: entry.governance.declaration.reference,
    selectedTargets,
  }))
}

const STOPPED = { kind: 'unavailable', phase: 'stopped' } as const

async function installAssetBatch(
  input: Options,
  tenantRef: string,
  items: readonly AssetsReleaseItem[],
) {
  const revision = await input.assets.domainRevision()
  if (revision.kind !== 'domain') return revision
  const command = {
    operationId: canonicalDigest({
      kind: 'installReleaseAssets',
      tenantRef,
      items,
      revision: revision.revision,
    }),
    items,
  }
  return recognised(() => input.assets.installReleaseAssets(command))
}

async function installAssets(
  input: Options,
  tenantRef: string,
  tools: readonly AssetsReleaseItem[],
): Promise<ReadonlyMap<string, AssetsReleaseItemOutcome> | Unavailable> {
  const required = [...tools, ...(input.extraAssetItems ?? [])]
  const optional = input.optionalAssetItems ?? []
  if (required.length + optional.length === 0) return new Map()
  let result = await installAssetBatch(input, tenantRef, [...required, ...optional])
  if (result.kind !== 'committed' && optional.length > 0) {
    if (required.length > 0) {
      result = await installAssetBatch(input, tenantRef, required)
      if (result.kind !== 'committed') return { kind: 'unavailable', phase: 'assets' }
    }
    for (const item of optional) {
      const alone = await installAssetBatch(input, tenantRef, [item])
      if (alone.kind === 'committed') continue
      const reason = alone.kind === 'rejected' ? alone.reason : alone.kind
      input.warn(`the release asset ${item.assetRef} is not installed yet (${reason})`)
    }
    if (required.length === 0) return new Map()
  }
  if (result.kind !== 'committed') return { kind: 'unavailable', phase: 'assets' }
  return new Map(result.items.map(outcome => [outcome.assetRef, outcome]))
}

async function provisionSourceBatch(
  input: Options,
  tenantRef: string,
  items: readonly StandaloneProvisionItem[],
): Promise<ReadonlySet<string> | Unavailable> {
  if (items.length === 0) return new Set()
  const command = {
    operationId: canonicalDigest({
      kind: 'provisionToolSources',
      tenantRef,
      items,
      epoch: input.epoch,
    }),
    items,
  }
  const result = await recognised(() => input.organizationTargets.provisionMany(command))
  if (result.kind !== 'committed') return { kind: 'unavailable', phase: 'source' }
  return new Set(
    result.items.filter(item => item.status === 'ready').map(item => JSON.stringify(item.target)),
  )
}

async function heldSettingsOf(input: Options): Promise<GovernedToolSettings[]> {
  const items = [...(input.extraAssetItems ?? []), ...(input.optionalAssetItems ?? [])]
  const found = await Promise.all(
    items.map(async ({ assetRef, pinned, holding: { holdingRef, scopeRef } }) => {
      const read = await input.assets.readHolding({ holdingRef, scopeRef })
      return read.kind === 'holding' && read.holding.state === 'held'
        ? [
            {
              name: pinned.identity.name,
              assetRef,
              target: { kind: 'asset' as const, holdingRef, scopeRef },
            },
          ]
        : []
    }),
  )
  return found.flat()
}

export async function installToolGovernance(input: Options): Promise<ToolInstallationResult> {
  const organization = organizationCodec.encode(input.principal.tenant.organization)
  if (!organization.ok) return { kind: 'unavailable', phase: 'identity' }
  const tenantRef = input.scope.tenantRef
  const entries = input.release.manifest.entries
  const withdrawn = await withdrawDroppedTools({
    assets: input.assets,
    organizationTargets: input.organizationTargets,
    tenantRef,
    organizationId: organization.value,
    current: new Set(entries.map(entry => entry.asset.name)),
  })
  if (!withdrawn) return { kind: 'unavailable', phase: 'withdraw' }
  const halted = () => input.halted?.() === true
  if (halted()) return STOPPED
  const sources = planSources(entries, organization.value)
  if (sources.kind === 'invalid') return { kind: 'unavailable', phase: 'source' }
  const toolAssets = entries.map(entry => ({
    entry,
    target: toolAssetTarget(entry, tenantRef),
    item: toolAssetItem(entry, tenantRef),
  }))
  const outcomes = await installAssets(
    input,
    tenantRef,
    toolAssets.map(({ item }) => item),
  )
  if (!(outcomes instanceof Map)) return outcomes as Unavailable
  const readySources = await provisionSourceBatch(
    input,
    tenantRef,
    sources.items.map(({ item }) => item),
  )
  if (!(readySources instanceof Set)) return readySources as Unavailable
  if (halted()) return STOPPED
  const prepared: Prepared[] = []
  for (const { entry, target, item } of toolAssets) {
    const asset = outcomes.get(item.assetRef)
    if (asset === undefined) return { kind: 'unavailable', phase: 'assets' }
    const declaration = entry.governance.declaration
    const definition = declaration.settings[0]
    const sourceReady =
      definition !== undefined &&
      readySources.has(
        JSON.stringify(
          toolOrganizationSourceItem({
            organizationId: organization.value,
            definition,
          }).record.target,
        ),
      )
    prepared.push({
      kind: 'prepared',
      entry,
      selectedTargets: asset.status === 'ready' && sourceReady ? [target] : [],
      settings:
        definition === undefined || asset.status === 'inactive'
          ? undefined
          : {
              name: entry.asset.name,
              assetRef: toolAssetPublication(entry).assetRef,
              target,
            },
    })
  }
  const members = await registerPrepared(input, prepared)
  if (halted()) return STOPPED
  if (typeof members === 'string')
    return { kind: 'unavailable', phase: 'contribute', reason: members }
  const governed = prepared.flatMap(({ settings }) => (settings === undefined ? [] : [settings]))
  const reconciliation = { ...input, tenantRef }
  const settled = [...governed, ...(await heldSettingsOf(input))]
  await Promise.all(settled.map(asset => reconcileToolSettings(reconciliation, asset)))
  return (input.adoptCollection ?? (tools => adoptMembers(input, tools)))(members)
}
