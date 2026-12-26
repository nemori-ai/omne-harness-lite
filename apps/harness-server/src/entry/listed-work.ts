import { Service, type Context } from '@deepseek-ai/cordis'
import type { Attendance, SessionAccess } from '@omne-harness/session-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { DRIVEN_WORK_NEED } from '@omne-harness/session-cordis-contract/cordis'

/** Whether a list of works names the work of a session, which goes on in that session. */
export type WorkListed =
  | Readonly<{ kind: 'listed'; says: string | null }>
  | Readonly<{ kind: 'not-listed' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
export type WorkAsked = Pick<SessionAccess<unknown>, 'tenant' | 'session'>
export type ListedWorkReads = (at: WorkAsked, need: string) => Promise<WorkListed>

export const unavailable = (diagnostic: string): WorkListed => ({ kind: 'unavailable', diagnostic })

/** The lists of works, read as the tenant-level scope: whoever asks hands over a session and a need, not a principal. */
export abstract class ListedWorkService extends Service {
  static readonly provide = 'listedWork'
  constructor(ctx: Context) {
    super(ctx, ListedWorkService.provide)
  }
  abstract readonly read: ListedWorkReads
}
export const listedWorkKey = ListedWorkService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    listedWork: ListedWorkService
  }
}

/** The same, read by a row at each ask: the service may be away. */
export const listedWorkOf =
  (ctx: Context): ListedWorkReads =>
  async (at, need) =>
    ctx.get(listedWorkKey, false)?.read(at, need) ?? unavailable('the lists of works are not here')

/** Whether a round of a session goes on as attended: one whose work somebody drives in place of the person does not, whatever it was made as. */
export async function attendanceOf(
  listed: ListedWorkReads,
  at: WorkAsked,
  standing: Attendance,
): Promise<Outcome<Attendance, string>> {
  if (standing === 'unattended') return succeed(standing)
  const driven = await listed(at, DRIVEN_WORK_NEED)
  if (driven.kind === 'unavailable') return fail(driven.diagnostic)
  return succeed(driven.kind === 'listed' ? 'unattended' : standing)
}
