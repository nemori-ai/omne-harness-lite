import type { ToolPlacement } from '@omne-harness/tool-contract'

/** One execution slot as a placement sees it: how full it is, and what a call placed on it finds there. */
export type SlotStanding = Readonly<{
  slot: string
  queued: number
  capacity: number
  resources: readonly ToolPlacement['resources'][number][]
  executions: readonly ToolPlacement['execution'][]
}>

export type PlacementRule = Readonly<{ enabled: boolean; queueBound: number }>

const offers = (slot: SlotStanding, needs: ToolPlacement): boolean =>
  slot.executions.includes(needs.execution) &&
  needs.resources.every(resource => slot.resources.includes(resource))

/** The slot a call runs on: its own, unless placing is on, the tool declared what it needs, its own queue is
 *  over the bound, and another slot offers that, has room and is less full; then the least full of those. */
export function placeCall(
  input: Readonly<{
    rule: PlacementRule
    needs: ToolPlacement | undefined
    own: SlotStanding
    others: readonly SlotStanding[]
  }>,
): string {
  const { rule, needs, own } = input
  if (!rule.enabled || needs === undefined || own.queued <= rule.queueBound) return own.slot
  let best: SlotStanding | undefined
  for (const other of input.others) {
    if (other.slot === own.slot || other.queued >= other.capacity || other.queued >= own.queued)
      continue
    if (!offers(other, needs)) continue
    if (
      best === undefined ||
      other.queued < best.queued ||
      (other.queued === best.queued && other.slot < best.slot)
    )
      best = other
  }
  return best?.slot ?? own.slot
}
