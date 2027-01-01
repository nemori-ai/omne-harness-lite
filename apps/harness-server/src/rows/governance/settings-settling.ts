import { canonicalText } from '@omne-harness/authorization'
import {
  rememberingDeclarations,
  type PreviousDeclarations,
  type UnsettledSettings,
} from './earlier-declarations.ts'
import type {
  AssetTarget,
  SettingDefinitions,
  SettingsRebase,
  SettingsState,
  SettingsTarget,
} from '@omne-harness/settings'
import type {
  ReleaseSettingsRebaseDecision,
  ReleaseSettingsRebaseResult,
} from './settings-rebase.ts'
import { isTakenBy, releaseRebaseAssignments } from './tool-settings-rebase.ts'
import { unendedAgain } from './unended-again.ts'

export type ReleaseSettingsMaintenance = Readonly<{
  /** Among the named targets, or all when none is named, in one read: `unfit` where it does not hold them, or one is gone. */
  unsettled(
    targets: readonly SettingsTarget[],
  ): Promise<readonly UnsettledSettings[] | 'unfit' | 'unknown'>
  rebase(
    target: SettingsTarget,
    decide: ReleaseSettingsRebaseDecision,
  ): Promise<ReleaseSettingsRebaseResult>
}>
export type Settling = Readonly<{
  releaseSettings: ReleaseSettingsMaintenance
  previous: PreviousDeclarations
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

// What changes between two batches is left to the pass its change asks for, and the store judges each move again as it commits.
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

/** One way for every asset a tenant holds, whatever its category and whether it is enabled; an independent target is moved by whoever opens it. */
export function settingsSettling(given: Settling) {
  const earlier = rememberingDeclarations(given.previous)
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

  /** False while another try could move something. */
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
