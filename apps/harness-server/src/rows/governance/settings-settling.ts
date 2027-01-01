import { MAX_ASSET_PAGE } from '@omne-harness/assets'
import type { AssetsLocal } from '@omne-harness/assets-local'
import { canonicalText } from '@omne-harness/authorization'
import type {
  AssetTarget,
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
  declared: SettingsDefinitionRef
}>
export type ReleaseSettingsMaintenance = Readonly<{
  /** Those of the named targets, or of every one when none is named, whose stored values are of another declaration than
   * the one in force. One read, so `unfit` where it does not hold them all or one of them is gone. */
  unsettled(
    targets: readonly SettingsTarget[],
  ): Promise<readonly UnsettledSettings[] | 'unfit' | 'unknown'>
  rebase(
    target: SettingsTarget,
    decide: ReleaseSettingsRebaseDecision,
  ): Promise<ReleaseSettingsRebaseResult>
}>
type Previous =
  | Readonly<{ kind: 'found'; definition: SettingDefinitions }>
  | Readonly<{ kind: 'absent'; isKnown?: true }>
  | Readonly<{ kind: 'unknown' }>
export type PreviousDeclarations = (
  each: Pick<UnsettledSettings, 'target' | 'stored' | 'declared'>,
) => Promise<Previous>
export type Settling = Readonly<{
  releaseSettings: ReleaseSettingsMaintenance
  previous: PreviousDeclarations
  /** What the tenant holds that may have settings: asked only when one read does not hold them all. */
  held(): Promise<readonly AssetTarget[] | 'unknown'>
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
  return async ({ target, stored: { definitionRef } }) => {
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

/** Versions are only ever added and never rewritten, so what was found of them, or not found in them, holds until the
 * asset declares something else. Kept in this process, for as long as the target is unsettled. */
function remembering(previous: PreviousDeclarations) {
  const known = new Map<string, Previous>()
  const keyOf = ({ target, stored, declared }: Parameters<PreviousDeclarations>[0]) =>
    canonicalText([target, stored.definitionRef, declared])
  return {
    async of(each: Parameters<PreviousDeclarations>[0]): Promise<Previous> {
      if (each.target.kind !== 'asset') return previous(each)
      const key = keyOf(each)
      const kept = known.get(key)
      if (kept !== undefined) return kept
      const found = await previous(each)
      if (found.kind !== 'unknown')
        known.set(key, found.kind === 'absent' ? { ...found, isKnown: true } : found)
      return found
    },
    forget: (each: UnsettledSettings) => void known.delete(keyOf(each)),
    keepOnly(unsettled: readonly UnsettledSettings[]): void {
      const keys = new Set(unsettled.map(keyOf))
      for (const key of known.keys()) if (!keys.has(key)) known.delete(key)
    },
  }
}

type Ended = 'settled' | 'left' | 'again'
async function settleOne(
  { releaseSettings, previous, tenantRef, warn }: Settling,
  each: UnsettledSettings,
  asked: boolean,
): Promise<Ended> {
  const { target, name, stored } = each
  const of = `the stored settings of ${name} in tenant ${tenantRef}`
  const unfinished = (step: string) => {
    warn(`${of} could not be brought onto its current declaration: ${step} unavailable`)
    return 'again' as const
  }
  const { definitionRef } = stored
  const before = await previous(each)
  if (before.kind === 'unknown') return unfinished('its earlier declarations')
  if (before.kind === 'absent' && !asked) {
    if (before.isKnown !== true)
      warn(
        `${of} are left as stored: nothing declares ${canonicalText(definitionRef)}, which they were set under; a person can clear them`,
      )
    return 'left'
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
  return rebased.kind === 'undecided' ? 'again' : 'settled'
}

const AT_ONCE = 64
type Found = Readonly<{ unsettled: readonly UnsettledSettings[]; whole: boolean }>

/** One read where it holds all; else what is held in batches, each halved while it does not fit. What changes between two
 * batches is left to the pass its change asks for, and a move is judged once more by the store as it commits. */
async function unsettledOf({ releaseSettings, held }: Settling): Promise<Found> {
  const once = await releaseSettings.unsettled([])
  if (once === 'unknown') return { unsettled: [], whole: false }
  if (once !== 'unfit') return { unsettled: once, whole: true }
  const targets = await held()
  if (targets === 'unknown') return { unsettled: [], whole: false }
  const found: UnsettledSettings[] = []
  let whole = true
  const batches: (readonly AssetTarget[])[] = []
  for (let at = 0; at < targets.length; at += AT_ONCE) batches.push(targets.slice(at, at + AT_ONCE))
  for (let batch = batches.shift(); batch !== undefined; batch = batches.shift()) {
    const read = await releaseSettings.unsettled(batch)
    if (read === 'unknown') return { unsettled: found, whole: false }
    if (read !== 'unfit') found.push(...read)
    else if (batch.length === 1) whole = false
    else batches.unshift(batch.slice(0, batch.length / 2), batch.slice(batch.length / 2))
  }
  return { unsettled: found, whole }
}

/** One way for every asset a tenant holds, whatever its category and whether it is enabled: one pass after each change of
 * the assets, and again after a pause while something is left over; no two side by side. An independent target is moved by
 * whoever opens it. */
export function settingsSettling(given: Settling) {
  const earlier = remembering(given.previous)
  const input = { ...given, previous: earlier.of }
  let running: Promise<unknown> = Promise.resolve()
  let waits = false
  let closed = false
  const again = unendedAgain(() => changed())

  async function settle(each: UnsettledSettings, asked: boolean): Promise<Ended> {
    const ended = await settleOne(input, each, asked)
    if (ended === 'settled') earlier.forget(each)
    return ended
  }
  async function settleAll(): Promise<boolean> {
    const { unsettled, whole } = await unsettledOf(input)
    if (!whole)
      input.warn(
        `the stored settings of tenant ${input.tenantRef} could not all be read to settle them`,
      )
    if (whole) earlier.keepOnly(unsettled)
    let isOver = whole
    for (const each of unsettled) {
      if (closed) return false
      if (each.target.kind === 'asset' && (await settle(each, false)) === 'again') isOver = false
    }
    return isOver
  }

  /** Whether nothing is left that another try could move. */
  function pass(): Promise<boolean> {
    const mine = running.then(async () => {
      waits = false
      if (closed) return false
      try {
        return (await again.attempt(async () => ({ whole: await settleAll() }))).whole
      } catch (error) {
        input.warn(`settling the stored settings of ${input.tenantRef} threw: ${String(error)}`)
        return false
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
      const found = await input.releaseSettings.unsettled([target])
      if (typeof found !== 'string') for (const each of found) await settle(each, true)
    },
    async close(): Promise<void> {
      closed = true
      again.close()
      await running
    },
  }
}
