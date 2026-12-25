import type { TenantId } from '@omne-harness/legal-identity'
import { mayHandOff, type SessionId, type WorkSnapshot } from '@omne-harness/session-contract'

const HANDOFF_CHAIN = 16

type Standing = Readonly<{ archive: string; originChain: readonly string[]; canHandoff: boolean }>

/** What a compaction may know of where this history came from, and whether this session would hand its work on. */
export function handoffStanding(
  snapshot: Pick<
    WorkSnapshot,
    'relation' | 'lifecycle' | 'frozen' | 'continuedBy' | 'creation'
  > | null,
  session: SessionId,
  openWork: number,
): Standing {
  const relation = snapshot?.relation ?? { kind: 'main' as const }
  const chain = relation.kind === 'handoff' ? (relation.chain ?? [relation.origin]) : []
  const canHandoff = snapshot !== null && mayHandOff(snapshot) && openWork === 0
  return { archive: session, originChain: chain.slice(-HANDOFF_CHAIN), canHandoff }
}

/** Whether a session that takes the work of this one over could be created now. */
export type SuccessorAdmitted = (tenant: TenantId, origin: WorkSnapshot) => Promise<boolean>

/** A compaction ends in a handoff only when the session that goes on can be created: nothing repairs a line without it. */
export async function handoffOffered(
  origin: WorkSnapshot | null,
  { tenant, session }: Readonly<{ tenant: TenantId; session: SessionId }>,
  openWork: number,
  admitted: SuccessorAdmitted | undefined,
): Promise<Standing> {
  const standing = handoffStanding(origin, session, openWork)
  if (origin === null || !standing.canHandoff) return standing
  const canHandoff = (await admitted?.(tenant, origin).catch(() => false)) === true
  return { ...standing, canHandoff }
}
