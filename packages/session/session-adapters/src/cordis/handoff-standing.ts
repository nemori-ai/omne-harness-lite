import { Service, type Context } from '@deepseek-ai/cordis'
import {
  atHandoffLimit,
  mayHandOff,
  type SessionAccess,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'

type Standing = Readonly<{ archive: string; canHandoff: boolean }>
type Asked = Parameters<typeof atHandoffLimit>[0]

/** Whether somebody lifted the limit of the handoffs of this work thread. */
export type HandoffsLifted<P> = (
  access: SessionAccess<P>,
  work: Pick<WorkSnapshot, 'changes'>,
) => Promise<boolean>

export const handoffsLiftedKey = 'sessionHandoffsLifted'
declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionHandoffsLifted: SessionHandoffsLifted
  }
}
export class SessionHandoffsLifted extends Service {
  readonly read: HandoffsLifted<unknown>
  constructor(ctx: Context, read: HandoffsLifted<unknown>) {
    super(ctx, handoffsLiftedKey)
    this.read = read
  }
}
export const handoffsLiftedIn =
  (ctx: Context): HandoffsLifted<unknown> =>
  async (access, work) =>
    (await ctx.get(handoffsLiftedKey, false)?.read(access, work)) ?? false

/** The limit holds this session back. It is read only where it matters, and holds while that cannot be read. */
export async function heldAtLimit<P>(
  snapshot: Asked & Pick<WorkSnapshot, 'changes'>,
  access: SessionAccess<P>,
  lifted: HandoffsLifted<P> | undefined,
): Promise<boolean> {
  if (!atHandoffLimit(snapshot)) return false
  return !(await lifted?.(access, snapshot).catch(() => false))
}

/** What a compaction may know of its session: the log it reads the older part from, and whether the work can go on in the next one. */
export const handoffStanding = (
  snapshot: Asked | null,
  session: SessionId,
  openWork: number,
  held = false,
): Standing => ({
  archive: session,
  canHandoff: snapshot !== null && mayHandOff(snapshot) && openWork === 0 && !held,
})
