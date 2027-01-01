import {
  settingsSourceIdentities,
  targetSortKey,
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
type Owner = Pick<
  ReturnType<typeof createStandaloneSettingsOwner>,
  'readTarget' | 'mutate' | 'openTargets'
>
type Found = Extract<Awaited<ReturnType<Owner['readTarget']>>, { kind: 'found' }>
export type IndependentTargetsInput = Readonly<{
  owner: Owner
  tenantRef: string
  releaseSettings: Pick<ReleaseSettingsMaintenance<SettingsTarget>, 'rebase'>
  holdings: Readonly<{
    of(asset: Readonly<{ category: string; name: string }>): Promise<string | undefined>
    isRemoved(holdingRef: string): Promise<boolean>
  }>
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

function assetOf(providerId: string): Readonly<{ category: string; name: string }> | undefined {
  const at = providerId.indexOf(':')
  return at <= 0 ? undefined : { category: providerId.slice(0, at), name: providerId.slice(at + 1) }
}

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

const namesOf = (definition: Pick<SettingDefinitions, 'providerId' | 'definitionId'>) =>
  `${definition.providerId}/${definition.definitionId}`

/** What was set under the definition before the one in force goes on where it means the same. */
async function carryOver(
  { releaseSettings, tenantRef, warn }: IndependentTargetsInput,
  target: IndependentTarget,
  before: SettingDefinitions,
): Promise<IndependentGroupState> {
  let lost: readonly string[] = []
  const digest = independentDefinitionRef(before).digest
  const rebased = await releaseSettings.rebase(target, (stored, next) => {
    if (stored.definitionRef.digest !== digest) return undefined
    const assignments = releaseRebaseAssignments(before, stored.state, next)
    lost = assignments.flatMap(each => (each.disposition === 'discard' ? [each.itemId] : []))
    return assignments
  })
  if (rebased.kind === 'rebased' && lost.length > 0)
    warn(
      `the independent settings ${namesOf(target)} in tenant ${tenantRef} were moved to their new declaration without what was set of ${lost.join(', ')}: it takes them no more`,
    )
  return rebased.kind === 'rebased' || rebased.kind === 'current' ? 'ready' : 'unavailable'
}

const sameContent = (one: unknown, other: unknown) =>
  canonicalDigest(one) === canonicalDigest(other)

async function provisionOne(
  input: IndependentTargetsInput,
  definition: SettingDefinitions,
  target: IndependentTarget,
): Promise<IndependentGroupState> {
  const { owner, tenantRef } = input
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
        const carried = await carryOver(input, target, current.before)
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

/** A target an asset brought is of the holding that brought it, and is retired once that one is removed. */
function bringersOf({ owner, tenantRef, holdings, warn }: IndependentTargetsInput) {
  let asked = new Map<string, Promise<string | undefined>>()
  let swept: typeof asked | undefined
  let sweeping: Readonly<{ of: typeof asked; done: Promise<void> }> | undefined

  const holdingOf = (providerId: string, asset: NonNullable<ReturnType<typeof assetOf>>) => {
    const known = asked.get(providerId)
    if (known !== undefined) return known
    const mine = asked
    const answer = holdings.of(asset)
    mine.set(providerId, answer)
    answer.catch(() => mine.delete(providerId))
    return answer
  }
  async function targetNow(
    named: Pick<IndependentTarget, 'providerId' | 'definitionId'>,
  ): Promise<IndependentTarget | undefined> {
    const plain = independentTarget(named, tenantRef)
    const asset = assetOf(named.providerId)
    if (asset === undefined) return plain
    const holdingRef = await holdingOf(named.providerId, asset)
    return holdingRef === undefined ? undefined : { ...plain, holdingRef }
  }
  async function retire(target: IndependentTarget, expectedRevision: number): Promise<void> {
    const command = { kind: 'retire' as const, target, expectedRevision }
    const operationId = canonicalDigest({ owner: OWNER, command })
    if ((await owner.mutate({ ...command, operationId })).kind === 'committed') return
    const left = await owner.readTarget(target)
    if (left.kind !== 'found' || !left.retired) throw new Error(`${namesOf(target)} is still open`)
  }
  async function retireGone(): Promise<void> {
    for (let after: string | null = null; ;) {
      const page = await owner.openTargets({ scopeRef: tenantRef, after })
      if (page.kind !== 'targets') throw new Error(page.reason)
      for (const { target, ownerRevision } of page.targets) {
        if (target.kind !== 'independent' || assetOf(target.providerId) === undefined) continue
        const { holdingRef } = target
        const isOpenedByNameAlone = holdingRef === undefined
        if (isOpenedByNameAlone || (await holdings.isRemoved(holdingRef)))
          await retire(target, ownerRevision)
      }
      if (page.next === null) return
      after = page.next
    }
  }
  return {
    targetNow,
    changed() {
      asked = new Map()
    },
    async sweep(): Promise<void> {
      const mine = asked
      if (swept === mine) return
      if (sweeping?.of === mine) return sweeping.done
      const earlier = sweeping?.done
      const done = (async () => {
        await earlier
        try {
          await retireGone()
          swept = mine
        } catch (error) {
          warn(
            `the settings removed assets left in tenant ${tenantRef} are not all retired: ${String(error)}`,
          )
        }
      })()
      sweeping = { of: mine, done }
      await done
      if (sweeping.done === done) sweeping = undefined
    },
  }
}

/** Opens a tenant's independent targets group by group; one opening per declaration is in flight. */
export function independentTargetsOf(input: IndependentTargetsInput) {
  const ready = new Set<string>()
  const opening = new Map<string, Promise<IndependentGroupState>>()
  const bringers = bringersOf(input)
  const open = (identity: string, definition: SettingDefinitions, target: IndependentTarget) => {
    const known = opening.get(identity)
    if (known !== undefined) return known
    const started = provisionOne(input, definition, target)
      .catch(() => 'unavailable' as const)
      .then(state => {
        opening.delete(identity)
        if (state === 'ready') ready.add(identity)
        return state
      })
    opening.set(identity, started)
    return started
  }
  const stateOf = async (definition: SettingDefinitions): Promise<IndependentGroupState> => {
    const target = await bringers.targetNow(definition).catch(() => undefined)
    if (target === undefined) return 'unavailable'
    const identity = JSON.stringify([targetSortKey(target), canonicalDigest(definition)])
    return ready.has(identity) ? 'ready' : open(identity, definition, target)
  }
  return {
    changed: bringers.changed,
    async current(target: SettingsTarget): Promise<SettingsTarget> {
      if (target.kind !== 'independent' || target.holdingRef !== undefined) return target
      return (await bringers.targetNow(target)) ?? target
    },
    async ensure(
      definitions: readonly SettingDefinitions[],
    ): Promise<ReadonlyMap<string, IndependentGroupState>> {
      const states = new Map<string, IndependentGroupState>()
      for (const definition of definitions) {
        const key = JSON.stringify([definition.providerId, definition.definitionId])
        states.set(key, await stateOf(definition))
      }
      await bringers.sweep()
      return states
    },
  }
}
