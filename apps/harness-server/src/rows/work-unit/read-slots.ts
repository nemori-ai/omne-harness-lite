import type { AskAnswer, UnitPeers } from '@omne-harness/sqlite-provider'
import { UNIT_HOLDER_UNREACHABLE } from '@omne-harness/sqlite-provider'
import { announceToParent } from '../../parent-channel.ts'
import { unitOwnerOf } from '../../roles.ts'

type LeftBy = (owner: string) => Promise<readonly string[]>

/** No worker answers this topic: one that is up says so, one that is not cannot be reached. */
const ROLL_CALL = 'work-unit.roll-call'

/** The slots a read across slots asks: this one, those that answer, and those that left units in the ledger.
 *  A slot that never ran holds nothing and is not asked; one that left units and is down is started when asked. */
export function readSlots(
  peers: UnitPeers,
  workers: number,
  leftBy: LeftBy | undefined,
  want: (owners: readonly string[]) => void = owners =>
    announceToParent({ announce: 'wanted', owners }),
): Readonly<{ slots(): readonly string[]; learn(): Promise<void>; peers: UnitPeers }> {
  const owners = Array.from({ length: workers }, (_, slot) => unitOwnerOf(slot))
  const known = new Set<string>([peers.self])
  const slots = (): readonly string[] => owners.filter(owner => known.has(owner))
  const learn = async (): Promise<void> => {
    for (const owner of owners) {
      if (known.has(owner)) continue
      const answer = await peers.ask(owner, ROLL_CALL, null)
      const reached = answer.kind !== 'unknown' || answer.diagnostic !== UNIT_HOLDER_UNREACHABLE
      const left = reached ? [] : await leftBy?.(owner).catch(() => undefined)
      if (reached || left === undefined || left.length > 0) known.add(owner)
    }
  }
  const asking: UnitPeers = {
    ...peers,
    ask: async (owner, topic, asked): Promise<AskAnswer> => {
      const answer = await peers.ask(owner, topic, asked)
      if (answer.kind === 'unknown' && answer.diagnostic === UNIT_HOLDER_UNREACHABLE) want([owner])
      return answer
    },
  }
  return { slots, learn, peers: asking }
}
