import {
  mayHandOff,
  reselectedInRun,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'

const HANDOFF_CHAIN = 16

/** What a compaction may know of where this history came from, and whether it may end in a handoff. */
export function handoffStanding(
  snapshot: Pick<
    WorkSnapshot,
    'relation' | 'lifecycle' | 'frozen' | 'continuedBy' | 'creation' | 'changes' | 'run'
  > | null,
  session: SessionId,
  openWork: number,
): Readonly<{ archive: string; originChain: readonly string[]; canHandoff: boolean }> {
  const relation = snapshot?.relation ?? { kind: 'main' as const }
  const chain = relation.kind === 'handoff' ? (relation.chain ?? [relation.origin]) : []
  const canHandoff =
    snapshot !== null &&
    mayHandOff(snapshot) &&
    // A loop chosen meanwhile, a call that comes in above all, is for the next Run of this session.
    !reselectedInRun(snapshot) &&
    snapshot.lifecycle === 'active' &&
    snapshot.frozen === null &&
    openWork === 0
  return { archive: session, originChain: chain.slice(-HANDOFF_CHAIN), canHandoff }
}
