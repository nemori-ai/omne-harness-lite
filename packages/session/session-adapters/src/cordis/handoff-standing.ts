import { Service, type Context } from '@deepseek-ai/cordis'
import {
  atHandoffLimit,
  holdsTheRequest,
  mayHandOff,
  type SessionAccess,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'

type Standing = Readonly<{ archive: string; canHandoff: boolean; handoffsSpent?: true }>
type Asked = Parameters<typeof atHandoffLimit>[0] &
  Parameters<typeof mayHandOff>[0] &
  Parameters<typeof holdsTheRequest>[0] &
  Pick<WorkSnapshot, 'outOfHandoffs'>

/** How often a work thread hands off, and whether somebody lifted that for one of them; null while that cannot be read. */
export type HandoffLimit<P> = Readonly<{
  most: number
  lifted(access: SessionAccess<P>, work: Pick<WorkSnapshot, 'changes'>): Promise<boolean | null>
}>
export type HandoffLimitNow<P> = () => HandoffLimit<P> | null

export const handoffLimitKey = 'sessionHandoffLimit'
declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionHandoffLimit: SessionHandoffLimit
  }
}
export class SessionHandoffLimit extends Service {
  readonly now: HandoffLimit<unknown>
  constructor(ctx: Context, now: HandoffLimit<unknown>) {
    super(ctx, handoffLimitKey)
    this.now = now
  }
}
export const handoffLimitIn =
  (ctx: Context): HandoffLimitNow<unknown> =>
  () =>
    ctx.get(handoffLimitKey, false)?.now ?? null

export type AtLimit =
  | Readonly<{ kind: 'free' }>
  /** Used up: the session is the last one of its work. */
  | Readonly<{ kind: 'spent'; most: number }>
  /** It cannot be read now: the work is not handed on, and is not ended for it either. */
  | Readonly<{ kind: 'unread' }>

export async function atLimit<P>(
  snapshot: Asked & Pick<WorkSnapshot, 'changes'>,
  access: SessionAccess<P>,
  limit: HandoffLimit<P> | null,
): Promise<AtLimit> {
  // The first session is within any limit.
  if (!atHandoffLimit(snapshot, limit?.most ?? 1)) return { kind: 'free' }
  if (limit === null) return { kind: 'unread' }
  const lifted = await limit.lifted(access, snapshot).catch(() => null)
  if (lifted === null) return { kind: 'unread' }
  return lifted ? { kind: 'free' } : { kind: 'spent', most: limit.most }
}

/** What a compaction may know of its session: the log it reads the older part from, and whether the work can go on in the next one. */
export const handoffStanding = (
  snapshot: Asked | null,
  session: SessionId,
  openWork: number,
  at: AtLimit = { kind: 'free' },
): Standing => {
  // The compaction somebody asked for is what is being answered, not something the answer waits for.
  const awaited = openWork - (snapshot !== null && holdsTheRequest(snapshot) ? 1 : 0)
  // Work that came to its end here stays there, whatever is said next, until somebody lifts the limit.
  const ended = awaited === 0 || snapshot?.outOfHandoffs === true
  return {
    archive: session,
    canHandoff: snapshot !== null && mayHandOff(snapshot) && openWork === 0 && at.kind === 'free',
    ...(at.kind === 'spent' && ended ? { handoffsSpent: true } : {}),
  }
}
