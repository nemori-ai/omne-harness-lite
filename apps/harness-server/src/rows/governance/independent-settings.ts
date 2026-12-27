import {
  settingsSourceIdentities,
  type IndependentTarget,
  type SettingDefinitions,
  type SettingsTarget,
} from '@omne-harness/settings'
import type { createStandaloneSettingsOwner } from '@omne-harness/settings-local'
import { canonicalDigest } from '@omne-harness/tool'
import {
  releaseRebaseAssignments,
  type ReleaseSettingsMaintenance,
} from './tool-settings-rebase.ts'

export const INDEPENDENT_SETTINGS_CONFIGURATION = {
  destination: 'harness.governance.independent-settings',
  sourceRoute: 'harness.governance.independent-settings',
}
const OWNER = 'harness.independent-settings'

export type IndependentGroupState = 'ready' | 'unavailable'
type Owner = Pick<ReturnType<typeof createStandaloneSettingsOwner>, 'readTarget' | 'mutate'>
type Found = Extract<Awaited<ReturnType<Owner['readTarget']>>, { kind: 'found' }>
export type IndependentTargetsInput = Readonly<{
  owner: Owner
  tenantRef: string
  releaseSettings: Pick<ReleaseSettingsMaintenance<SettingsTarget>, 'rebase'>
  warn(message: string): void
}>

export function independentTarget(
  definition: Pick<SettingDefinitions, 'providerId' | 'definitionId'>,
  tenantRef: string,
): IndependentTarget {
  return {
    kind: 'independent',
    providerId: definition.providerId,
    definitionId: definition.definitionId,
    scopeRef: tenantRef,
  }
}

/** The reference the settings catalog gives a declaration: its version and the digest of its text. */
export function independentDefinitionRef(definition: SettingDefinitions) {
  return {
    providerId: definition.providerId,
    definitionId: definition.definitionId,
    version: definition.version,
    digest: canonicalDigest(definition).slice('sha256:'.length),
  }
}

function sourceLayout(tenantRef: string) {
  return [
    {
      sourceId: 'tenant',
      ownerRef: OWNER,
      scope: { kind: 'tenant' as const, subjectRef: tenantRef },
    },
  ]
}

const namesOf = (definition: SettingDefinitions) =>
  `${definition.providerId}/${definition.definitionId}`

/** What was set under the definition before the one in force goes on where it means the same. */
async function carryOver(
  { releaseSettings, tenantRef, warn }: IndependentTargetsInput,
  definition: SettingDefinitions,
  before: SettingDefinitions,
): Promise<IndependentGroupState> {
  let lost: readonly string[] = []
  const digest = independentDefinitionRef(before).digest
  const rebased = await releaseSettings.rebase(
    independentTarget(definition, tenantRef),
    (stored, next) => {
      if (stored.definitionRef.digest !== digest) return undefined
      const assignments = releaseRebaseAssignments(before, stored.state, next)
      lost = assignments.flatMap(each => (each.disposition === 'discard' ? [each.itemId] : []))
      return assignments
    },
  )
  if (rebased.kind === 'rebased' && lost.length > 0)
    warn(
      `the independent settings ${namesOf(definition)} in tenant ${tenantRef} were moved to their new declaration without what was set of ${lost.join(', ')}: it takes them no more`,
    )
  return rebased.kind === 'rebased' || rebased.kind === 'current' ? 'ready' : 'unavailable'
}

const sameContent = (one: unknown, other: unknown) =>
  canonicalDigest(one) === canonicalDigest(other)

async function provisionOne(
  input: IndependentTargetsInput,
  definition: SettingDefinitions,
): Promise<IndependentGroupState> {
  const { owner, tenantRef } = input
  const target = independentTarget(definition, tenantRef)
  const layout = sourceLayout(tenantRef)
  const provision = (expectedRevision: number | null) => {
    const command = {
      kind: 'provision' as const,
      expectedRevision,
      record: {
        publicationRef: null,
        target,
        definition,
        sources: layout,
        grants: [{ sourceId: 'tenant', actions: ['set' as const, 'clear' as const] }],
      },
    }
    return owner.mutate({ ...command, operationId: canonicalDigest({ owner: OWNER, command }) })
  }
  const usable = ({ retired, projection }: Found) =>
    !retired && sameContent(settingsSourceIdentities(projection.sources), layout)

  // Two commits move a target: the definition, then what was set under the one before. A process that is gone between
  // them leaves the one before in the record, so the next one ends the move before it begins another.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const current = await owner.readTarget(target)
    if (current.kind === 'rejected') return 'unavailable'
    if (current.kind === 'found') {
      if (!usable(current)) return 'unavailable'
      const held = current.projection.definition
      if (current.before !== undefined) {
        const carried = await carryOver(input, held, current.before)
        if (carried !== 'ready') return carried
      }
      if (sameContent(held, definition)) return 'ready'
    }
    const written = await provision(
      current.kind === 'found' ? current.projection.ownerRevision : null,
    )
    if (written.kind === 'rejected' && written.reason !== 'revision_conflict') return 'unavailable'
  }
  return 'unavailable'
}

/** Opens a tenant's independent targets group by group; one opening per declaration is in flight. */
export function independentTargetsOf(input: IndependentTargetsInput) {
  const ready = new Set<string>()
  const opening = new Map<string, Promise<IndependentGroupState>>()
  const open = (identity: string, definition: SettingDefinitions) => {
    const known = opening.get(identity)
    if (known !== undefined) return known
    const started = provisionOne(input, definition)
      .catch(() => 'unavailable' as const)
      .then(state => {
        opening.delete(identity)
        if (state === 'ready') ready.add(identity)
        return state
      })
    opening.set(identity, started)
    return started
  }
  return {
    async ensure(
      definitions: readonly SettingDefinitions[],
    ): Promise<ReadonlyMap<string, IndependentGroupState>> {
      const states = new Map<string, IndependentGroupState>()
      for (const definition of definitions) {
        const key = JSON.stringify([definition.providerId, definition.definitionId])
        const identity = JSON.stringify([key, canonicalDigest(definition)])
        states.set(key, ready.has(identity) ? 'ready' : await open(identity, definition))
      }
      return states
    },
  }
}
