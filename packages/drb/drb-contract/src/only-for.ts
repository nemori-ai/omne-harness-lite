import type { ConsumerStands } from './ports.ts'
import { selectedDrb } from './attached.ts'
import type { DrbId } from './values.ts'

export type OnlyForFacts = Readonly<{
  drb: DrbId
  sleeping: boolean
  /** The consumer it is for is still to be asked to select it. */
  owed: boolean
  stands: ConsumerStands
  /** Another consumer that is not archived selects it, or a schedule means to work in it. */
  others: boolean
}>
export type OnlyForStep = 'stay' | 'sleep' | 'wake' | 'release'

/** What becomes of a DRB that is only for one consumer: it follows that consumer, and is released once nobody uses it. */
export function decideOnlyFor({ drb, sleeping, owed, stands, others }: OnlyForFacts): OnlyForStep {
  if (owed) return 'stay'
  const selects = stands.kind === 'there' && selectedDrb(stands.selected) === drb
  if (selects && !stands.archived) return sleeping ? 'wake' : 'stay'
  if (others) return 'stay'
  if (!selects) return 'release'
  return sleeping ? 'stay' : 'sleep'
}
