import { plainOf, type JobDetail } from './jobs.ts'

/** The session a Job is carried out in, with the run its work began in when that is known; null for any other Job,
 * and while what the execution left cannot be read: a session that cannot be read is not offered. */
export function sessionOf(
  where: JobDetail['where'],
): Readonly<{ session: string; run?: string }> | null {
  if (where?.kind !== 'session' || where.account === null) return null
  const { run } = where.account
  return run === null ? { session: where.session } : { session: where.session, run }
}

/** The Job that opened a session, among the Jobs it carries out: the one whose work asks for a new session. */
export function openerOf(items: readonly JobDetail[]): JobDetail | undefined {
  return items.find(item => {
    const work = plainOf(item.work) as { kind?: string; session?: { mode?: string } } | null
    return work?.kind === 'agent' && work.session?.mode === 'new'
  })
}

/** What a Job in a session delivered, as its session keeps it: null for a Job no session carries out, `unread` while it cannot be read. */
export function deliveredOf(where: JobDetail['where']): readonly string[] | 'unread' | null {
  if (where?.kind !== 'session') return null
  return where.account === null ? 'unread' : where.account.deliverables
}

export const DIRECT_PROVENANCE = '由一次直接发起的运行开启'
/** The one line a session says of the Job of a schedule that opened it. */
export const provenanceText = (label: string | null): string =>
  label === null ? '由一份日程开启' : `由日程「${label}」开启`
