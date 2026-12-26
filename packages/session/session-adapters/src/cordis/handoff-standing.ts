import { mayHandOff, type SessionId } from '@omne-harness/session-contract'

type Standing = Readonly<{ archive: string; canHandoff: boolean }>

/** What a compaction may know of its session: the log it reads the older part from, and whether the work can go on in the next one. */
export const handoffStanding = (
  snapshot: Parameters<typeof mayHandOff>[0] | null,
  session: SessionId,
  openWork: number,
): Standing => ({
  archive: session,
  canHandoff: snapshot !== null && mayHandOff(snapshot) && openWork === 0,
})
