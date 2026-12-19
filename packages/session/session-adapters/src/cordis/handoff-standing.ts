import type { SessionId, WorkSnapshot } from '@omne-harness/session-contract'

const HANDOFF_CHAIN = 16

/** What a compaction may know of where this history came from, and whether it may end in a handoff. */
export function handoffStanding(
  snapshot: Pick<WorkSnapshot, 'relation' | 'lifecycle' | 'frozen'> | null,
  session: SessionId,
  openWork: number,
): Readonly<{ archive: string; originChain: readonly string[]; canHandoff: boolean }> {
  const relation = snapshot?.relation ?? { kind: 'main' as const }
  const chain = relation.kind === 'handoff' ? (relation.chain ?? [relation.origin]) : []
  const canHandoff =
    snapshot !== null &&
    relation.kind !== 'child' &&
    snapshot.lifecycle === 'active' &&
    snapshot.frozen === null &&
    openWork === 0
  return { archive: session, originChain: chain.slice(-HANDOFF_CHAIN), canHandoff }
}
