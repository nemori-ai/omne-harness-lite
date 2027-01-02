import { canonicalText } from '@omne-harness/authorization'
import {
  rememberingDeclarations,
  type PreviousDeclarations,
  type UnsettledSettings,
} from './earlier-declarations.ts'
import type {
  AssetTarget,
  SettingDefinitions,
  SettingsDefinitionRef,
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

export type SeenUnsettled = Readonly<{
  target: SettingsTarget
  declared: SettingsDefinitionRef
  revision: number
}>
const keyOf = ({ target, declared, revision }: SeenUnsettled) =>
  canonicalText([target, declared, revision])
const keyIn = ({ stored, ...each }: UnsettledSettings) =>
  keyOf({ ...each, revision: stored.state.revision })

const AT_ONCE = 64
type Found = Readonly<{ unsettled: readonly UnsettledSettings[]; whole: boolean }>

// What changes between two batches is left to the pass its change asks for, and the store judges each move again as it commits.
async function unsettledAmong(
  { releaseSettings }: Settling,
  targets: readonly SettingsTarget[],
): Promise<Found> {
  const found: UnsettledSettings[] = []
  let whole = true
  const batches: (readonly SettingsTarget[])[] = []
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

async function unsettledOf(given: Settling): Promise<Found> {
  const once = await given.releaseSettings.unsettled([])
  if (once === 'unknown') return { unsettled: [], whole: false }
  if (once !== 'unfit') return { unsettled: once, whole: true }
  const targets = await given.held()
  return targets === 'unknown' ? { unsettled: [], whole: false } : unsettledAmong(given, targets)
}

/** One way for every asset a tenant holds, whatever its category and whether it is enabled; an independent target is moved by whoever opens it. */
export function settingsSettling(given: Settling) {
  const earlier = rememberingDeclarations(given.previous)
  const input = { ...given, previous: earlier.of }
  let running: Promise<unknown> = Promise.resolve()
  let waits = false
  let closed = false
  const again = unendedAgain(() => changed())
  // Those an attempt left unsettled: a read asks for none of them again, the retries above do.
  const left = new Set<string>()
  const inHand = new Map<string, Promise<void>>()

  async function settle(each: UnsettledSettings, asked: boolean): Promise<Ended> {
    const ended = await settleOne(input, each, asked)
    if (ended === 'settled') {
      earlier.forget(each)
      left.delete(keyIn(each))
    } else left.add(keyIn(each))
    return ended
  }
  async function settleAll(): Promise<boolean> {
    const { unsettled, whole } = await unsettledOf(input)
    if (!whole)
      input.warn(
        `the stored settings of tenant ${input.tenantRef} could not all be read to settle them`,
      )
    if (whole) {
      earlier.keepOnly(unsettled)
      const keys = new Set(unsettled.map(keyIn))
      for (const key of left) if (!keys.has(key)) left.delete(key)
    }
    let isOver = whole
    for (const each of unsettled) {
      if (closed) return false
      if (each.target.kind === 'asset' && (await settle(each, false)) === 'again') isOver = false
    }
    return isOver
  }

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
  async function settleSeen(seen: readonly SeenUnsettled[]): Promise<void> {
    if (closed) return
    try {
      const found = await unsettledAmong(
        input,
        seen.map(({ target }) => target),
      )
      if (!found.whole) for (const each of seen) left.add(keyOf(each))
      for (const each of found.unsettled) if (!closed) await settle(each, false)
    } catch (error) {
      for (const each of seen) left.add(keyOf(each))
      input.warn(`settling the stored settings of ${input.tenantRef} threw: ${String(error)}`)
    }
  }
  function changed(): void {
    if (waits || closed) return
    waits = true
    void pass()
  }
  return {
    pass,
    changed,
    /** Settles what a read came upon, those in hand by the attempt under way; false where none is worth one, nor another read. */
    async settleFor(seen: readonly SeenUnsettled[]): Promise<boolean> {
      const waiting = closed ? [] : seen.filter(each => !left.has(keyOf(each)))
      const fresh = waiting.filter(each => !inHand.has(keyOf(each)))
      if (fresh.length > 0) {
        const mine = running.then(() => settleSeen(fresh))
        running = mine
        for (const each of fresh) inHand.set(keyOf(each), mine)
        void mine.then(() => fresh.forEach(each => inHand.delete(keyOf(each))))
      }
      await Promise.all(waiting.map(each => inHand.get(keyOf(each))))
      return waiting.length > 0
    },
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
