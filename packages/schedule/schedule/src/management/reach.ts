import type {
  ScheduleCallContext,
  ScheduleExecutorAcceptance,
  ScheduleOwner,
  ScheduleWork,
} from '@omne-harness/schedule-contract'

/** The files a session reaches: every one, or only those of what it has attached. */
export type ScheduleSessionReach = 'every-file' | 'attached' | 'absent' | 'unknown'
export type ReadScheduleSessionReach = (
  owner: ScheduleOwner,
  sessionRef: string,
) => Promise<ScheduleSessionReach>

const ACCEPTED = { kind: 'accepted' } as const
const WIDER =
  'this work would run in a session that reaches every file, and the session of the caller reaches only what it has attached; have the work name the workspace or the DRB a new session is to work in, or a session that has one attached, or ask the owner to do it'

/** An agent leaves no work to a session that reaches more files than its own; whoever is no agent leaves any. */
export async function withinReach(
  read: ReadScheduleSessionReach,
  { actor, owner, originatingSessionRef: own }: ScheduleCallContext,
  work: ScheduleWork,
): Promise<ScheduleExecutorAcceptance> {
  if (actor.kind !== 'agent' || work.kind !== 'agent') return ACCEPTED
  const { session } = work
  const reachOf = async (sessionRef: string) => read(owner, sessionRef).catch(() => 'unknown')
  if (session.mode === 'existing') {
    if (session.sessionRef === own) return ACCEPTED
    const target = await reachOf(session.sessionRef)
    if (target === 'unknown')
      return { kind: 'unknown', reason: 'what the named session reaches cannot be read now' }
    if (target !== 'every-file') return ACCEPTED
  } else if (session.workspace !== null || session.drbRef !== undefined) return ACCEPTED
  switch (own === null ? 'absent' : await reachOf(own)) {
    case 'every-file':
      return ACCEPTED
    case 'attached':
      return { kind: 'refused', reason: WIDER }
    default:
      return {
        kind: 'unknown',
        reason: 'what the session of the caller reaches cannot be read now',
      }
  }
}
