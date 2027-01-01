import { MAX_ASSET_PAGE } from '@omne-harness/assets'
import type { AssetsLocal } from '@omne-harness/assets-local'
import { canonicalText } from '@omne-harness/authorization'
import type {
  SettingDefinitions,
  SettingsDefinitionRef,
  SettingsRebase,
  SettingsState,
  SettingsTarget,
} from '@omne-harness/settings'
import type { createStandaloneSettingsOwner } from '@omne-harness/settings-local'
import type {
  ReleaseSettingsRebaseDecision,
  ReleaseSettingsRebaseResult,
  ReleaseSettingsStored,
} from './settings-rebase.ts'
import {
  isTakenBy,
  releaseRebaseAssignments,
  settingsDefinitionRef,
} from './tool-settings-rebase.ts'
import { unendedAgain } from './unended-again.ts'

export type UnsettledSettings = Readonly<{
  target: SettingsTarget
  name: string
  stored: ReleaseSettingsStored
}>
export type ReleaseSettingsMaintenance = Readonly<{
  /** Every target whose stored values are of another declaration than the one in force, or the one named when it is such. */
  unsettled(target?: SettingsTarget): Promise<readonly UnsettledSettings[] | 'unknown'>
  rebase(
    target: SettingsTarget,
    decide: ReleaseSettingsRebaseDecision,
  ): Promise<ReleaseSettingsRebaseResult>
}>
type Previous =
  | Readonly<{ kind: 'found'; definition: SettingDefinitions }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'unknown' }>
export type PreviousDeclarations = (
  target: SettingsTarget,
  definitionRef: SettingsDefinitionRef,
) => Promise<Previous>
export type Settling = Readonly<{
  releaseSettings: ReleaseSettingsMaintenance
  previous: PreviousDeclarations
  tenantRef: string
  warn(message: string): void
}>

/** What stays when no earlier declaration vouches for the values and a person asked all the same: a gate means the same under each. */
function unvouchedAssignments(
  state: SettingsState,
  next: SettingDefinitions,
): SettingsRebase['assignments'] {
  const gate = (itemId: string) =>
    next.items.find(item => item.id === itemId && item.category === 'governance')
  return state.sources.flatMap(({ id, values }) =>
    values.map(value => {
      const item = gate(value.itemId)
      const stays = item !== undefined && isTakenBy(next, item, { id, values: [value] })
      return { sourceId: id, itemId: value.itemId, disposition: stays ? 'retain' : 'discard' }
    }),
  )
}

async function versionDeclaring(
  assets: Pick<AssetsLocal, 'listVersions' | 'readVersion'>,
  assetRef: string,
  definitionRef: SettingsDefinitionRef,
): Promise<Previous> {
  let after: string | null = null
  do {
    const page = await assets.listVersions({ assetRef, after, limit: MAX_ASSET_PAGE })
    if (page.kind !== 'page') return { kind: 'unknown' }
    for (const version of page.versions) {
      const read = await assets.readVersion({ assetRef, version })
      if (read.kind !== 'version') return { kind: 'unknown' }
      const { declaration } = read.version
      if (
        declaration.kind === 'declared' &&
        canonicalText(declaration.definitionRef) === canonicalText(definitionRef)
      )
        return { kind: 'found', definition: declaration.definition }
    }
    after = page.next
  } while (after !== null)
  return { kind: 'absent' }
}

export function previousDeclarations(
  sources: Readonly<{
    assets(): Promise<Pick<AssetsLocal, 'readHolding' | 'listVersions' | 'readVersion'> | undefined>
    targets: Pick<ReturnType<typeof createStandaloneSettingsOwner>, 'readTarget'>
  }>,
): PreviousDeclarations {
  return async (target, definitionRef) => {
    if (target.kind === 'asset') {
      const { holdingRef, scopeRef } = target
      const assets = await sources.assets()
      const held = await assets?.readHolding({ holdingRef, scopeRef })
      return assets === undefined || held?.kind !== 'holding'
        ? { kind: 'unknown' }
        : versionDeclaring(assets, held.holding.assetRef, definitionRef)
    }
    const read = await sources.targets.readTarget(target)
    if (read.kind !== 'found') return { kind: 'unknown' }
    const { before } = read
    return before !== undefined &&
      canonicalText(settingsDefinitionRef(before)) === canonicalText(definitionRef)
      ? { kind: 'found', definition: before }
      : { kind: 'absent' }
  }
}

/** False: it is not over, and is to be tried again. */
export async function settleSettings(
  { releaseSettings, previous, tenantRef, warn }: Settling,
  { target, name, stored }: UnsettledSettings,
  asked: boolean,
): Promise<boolean> {
  const of = `the stored settings of ${name} in tenant ${tenantRef}`
  const unfinished = (step: string) => {
    warn(`${of} could not be brought onto its current declaration: ${step} unavailable`)
    return false
  }
  const { definitionRef } = stored
  const before = await previous(target, definitionRef)
  if (before.kind === 'unknown') return unfinished('its earlier declarations')
  if (before.kind === 'absent' && !asked) {
    warn(
      `${of} are left as stored: nothing declares ${canonicalText(definitionRef)}, which they were set under; a person can clear them`,
    )
    return true
  }
  let lost: readonly string[] = []
  const rebased = await releaseSettings.rebase(target, (now, definition) => {
    if (canonicalText(now.definitionRef) !== canonicalText(definitionRef)) return undefined
    const assignments =
      before.kind === 'found'
        ? releaseRebaseAssignments(before.definition, now.state, definition)
        : unvouchedAssignments(now.state, definition)
    lost = assignments.flatMap(({ itemId, disposition }) =>
      disposition === 'discard' ? [itemId] : [],
    )
    return assignments
  })
  if (rebased.kind === 'unavailable') return unfinished(`rebase ${rebased.phase}`)
  if (rebased.kind === 'rebased' && lost.length > 0)
    warn(
      `${of} were moved to its new declaration without what was set of ${lost.join(', ')}: it takes them no more`,
    )
  return rebased.kind !== 'undecided'
}

// One way for every asset a tenant holds, whatever its category and whether it is enabled; an independent target is moved by whoever opens it.
export async function settleHeldSettings(input: Settling): Promise<boolean> {
  const found = await input.releaseSettings.unsettled()
  if (found === 'unknown') {
    input.warn(`the stored settings of tenant ${input.tenantRef} could not be read to settle them`)
    return false
  }
  let whole = true
  for (const each of found)
    if (each.target.kind === 'asset' && !(await settleSettings(input, each, false))) whole = false
  return whole
}

/** One pass after each change of the assets, and again after a pause while something is left over; no two side by side. */
export function settingsSettling(input: Settling) {
  let running: Promise<unknown> = Promise.resolve()
  let waits = false
  let closed = false
  const again = unendedAgain(() => changed())

  function pass(): Promise<void> {
    const mine = running.then(async () => {
      waits = false
      if (closed) return
      try {
        await again.attempt(async () => ({ whole: await settleHeldSettings(input) }))
      } catch (error) {
        input.warn(`settling the stored settings of ${input.tenantRef} threw: ${String(error)}`)
      }
    })
    running = mine
    return mine
  }
  function changed(): void {
    if (waits || closed) return
    waits = true
    void pass()
  }
  return {
    pass,
    changed,
    /** One target, because a person asked. */
    async settle(target: SettingsTarget): Promise<void> {
      const found = await input.releaseSettings.unsettled(target)
      if (found !== 'unknown') for (const each of found) await settleSettings(input, each, true)
    },
    async close(): Promise<void> {
      closed = true
      again.close()
      await running
    },
  }
}
