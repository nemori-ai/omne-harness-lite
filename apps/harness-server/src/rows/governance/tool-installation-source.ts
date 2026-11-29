import { settingsSourceIdentities, type SettingDefinitions } from '@omne-harness/settings'
import type {
  createStandaloneSettingsOwner,
  SettingsTargetProjection,
  StandaloneTargetReadResult,
} from '@omne-harness/settings-local'
import { canonicalDigest } from '@omne-harness/tool'
import { TOOL_GOVERNANCE_OWNER } from '../../entry/tool-permission-release.ts'
import { organizationSettingsSource } from './organization-settings.ts'

export type ToolSourceInstallation =
  | Readonly<{ kind: 'ready' | 'inactive'; source: ReturnType<typeof organizationSettingsSource> }>
  | Readonly<{ kind: 'unavailable' }>

type Installation = Readonly<{
  owner: ReturnType<typeof createStandaloneSettingsOwner>
  organizationId: string
  definition: SettingDefinitions
  ownerRef: string
}>

type Observed =
  | ToolSourceInstallation
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'outdated'; projection: SettingsTargetProjection }>
  | Readonly<{ kind: 'withdrawn'; revision: number }>

function sourceLayout({ organizationId, ownerRef }: Installation) {
  return [
    {
      sourceId: 'organization',
      ownerRef,
      scope: { kind: 'organization' as const, subjectRef: organizationId },
    },
  ]
}

function observe(
  current: StandaloneTargetReadResult,
  input: Installation,
  source: ReturnType<typeof organizationSettingsSource>,
): Observed {
  if (current.kind === 'rejected') return { kind: 'unavailable' }
  if (current.kind === 'not_found') return { kind: 'absent' }
  if (current.withdrawn) return { kind: 'withdrawn', revision: current.projection.ownerRevision }
  if (current.retired || !current.projection.enabled) return { kind: 'inactive', source }
  const { projection } = current
  if (
    canonicalDigest(settingsSourceIdentities(projection.sources)) !==
      canonicalDigest(sourceLayout(input)) ||
    projection.definition.providerId !== input.definition.providerId ||
    projection.definition.definitionId !== input.definition.definitionId
  )
    return { kind: 'unavailable' }
  return canonicalDigest(projection.definition) === canonicalDigest(input.definition)
    ? { kind: 'ready', source }
    : { kind: 'outdated', projection }
}

export function installToolOrganizationSource(
  input: Omit<Installation, 'ownerRef'>,
): Promise<ToolSourceInstallation> {
  return installOrganizationSource({ ...input, ownerRef: TOOL_GOVERNANCE_OWNER })
}

type Source = ReturnType<typeof organizationSettingsSource>

/** The release brings back what an earlier one took away: the same target, with what it kept. */
async function restored(input: Installation, source: Source, revision: number): Promise<Observed> {
  const command = { kind: 'restore' as const, target: source.target, expectedRevision: revision }
  const answer = await input.owner.mutate({
    ...command,
    operationId: canonicalDigest({ owner: input.ownerRef, command }),
  })
  if (answer.kind === 'rejected' && answer.reason !== 'revision_conflict')
    return { kind: 'unavailable' }
  return observe(await input.owner.readTarget(source.target), input, source)
}

function provision(
  input: Installation,
  source: Source,
  observed: Extract<Observed, Readonly<{ kind: 'absent' | 'outdated' }>>,
) {
  const outdated = observed.kind === 'outdated' ? observed.projection : undefined
  const record = {
    publicationRef: null,
    target: source.target,
    definition: input.definition,
    sources: sourceLayout(input),
    grants: outdated?.grants ?? [
      {
        sourceId: 'organization',
        actions: ['set' as const, 'clear' as const, 'lock' as const, 'unlock' as const],
      },
    ],
  }
  return { kind: 'provision' as const, record, expectedRevision: outdated?.ownerRevision ?? null }
}

export async function installOrganizationSource(
  input: Installation,
): Promise<ToolSourceInstallation> {
  const source = organizationSettingsSource(input)
  const first = observe(await input.owner.readTarget(source.target), input, source)
  const observed =
    first.kind === 'withdrawn' ? await restored(input, source, first.revision) : first
  if (observed.kind === 'withdrawn') return { kind: 'unavailable' }
  if (observed.kind !== 'absent' && observed.kind !== 'outdated') return observed
  const command = provision(input, source, observed)
  const result = await input.owner.mutate({
    ...command,
    operationId: canonicalDigest({ owner: input.ownerRef, command }),
  })
  if (result.kind === 'rejected' && result.reason !== 'revision_conflict')
    return { kind: 'unavailable' }
  const settled = observe(await input.owner.readTarget(source.target), input, source)
  return settled.kind === 'absent' || settled.kind === 'outdated' || settled.kind === 'withdrawn'
    ? { kind: 'unavailable' }
    : settled
}
