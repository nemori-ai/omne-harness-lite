import type { SettingDefinitions } from '@omne-harness/settings'
import type {
  createStandaloneSettingsOwner,
  StandaloneProvisionItem,
} from '@omne-harness/settings-local'
import { canonicalDigest } from '@omne-harness/tool'
import { TOOL_GOVERNANCE_OWNER } from '../../entry/tool-permission-release.ts'
import { organizationSettingsSource } from './organization-settings.ts'
import { recognised } from './release-asset-installation.ts'

export type ToolSourceInstallation =
  | Readonly<{ kind: 'ready' | 'inactive'; source: ReturnType<typeof organizationSettingsSource> }>
  | Readonly<{ kind: 'unavailable' }>

type Installation = Readonly<{
  owner: ReturnType<typeof createStandaloneSettingsOwner>
  organizationId: string
  definition: SettingDefinitions
  ownerRef: string
  /** The version is made out of what the settings mean, not of their words, nor of which actions a gate covers. */
  versionOfMeaning?: true
  /** The opening of the governance that asks: a request is never the one a release with another store made. */
  epoch: string
}>

const GRANTS = [
  {
    sourceId: 'organization',
    actions: ['set' as const, 'clear' as const, 'lock' as const, 'unlock' as const],
  },
]

function sourceLayout({
  organizationId,
  ownerRef,
}: Pick<Installation, 'organizationId' | 'ownerRef'>) {
  return [
    {
      sourceId: 'organization',
      ownerRef,
      scope: { kind: 'organization' as const, subjectRef: organizationId },
    },
  ]
}

export function toolOrganizationSourceItem(
  input: Pick<Installation, 'organizationId' | 'definition'> & { ownerRef?: string },
): StandaloneProvisionItem {
  const ownerRef = input.ownerRef ?? TOOL_GOVERNANCE_OWNER
  const source = organizationSettingsSource(input)
  return {
    record: {
      publicationRef: null,
      target: source.target,
      definition: input.definition,
      sources: sourceLayout({ organizationId: input.organizationId, ownerRef }),
      grants: GRANTS,
    },
  }
}

export async function installOrganizationSource(
  input: Installation,
): Promise<ToolSourceInstallation> {
  const source = organizationSettingsSource(input)
  const { versionOfMeaning } = input
  const item = {
    ...toolOrganizationSourceItem(input),
    ...(versionOfMeaning === undefined ? {} : { versionOfMeaning }),
  }
  const current = await input.owner.readTarget(source.target)
  if (current.kind === 'rejected') return { kind: 'unavailable' }
  const state =
    current.kind === 'found'
      ? {
          kind: 'found',
          revision: current.projection.ownerRevision,
          withdrawn: current.withdrawn === true,
        }
      : { kind: current.kind }
  const command = {
    operationId: canonicalDigest({ owner: input.ownerRef, epoch: input.epoch, item, state }),
    items: [item],
  }
  const result = await recognised(() => input.owner.provisionMany(command))
  if (result.kind !== 'committed') return { kind: 'unavailable' }
  const outcome = result.items[0]
  return outcome === undefined ? { kind: 'unavailable' } : { kind: outcome.status, source }
}

export function installToolOrganizationSource(
  input: Omit<Installation, 'ownerRef'>,
): Promise<ToolSourceInstallation> {
  return installOrganizationSource({ ...input, ownerRef: TOOL_GOVERNANCE_OWNER })
}
