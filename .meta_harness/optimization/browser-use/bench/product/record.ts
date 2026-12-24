/** What became of one task so far. An attempt is counted when it begins, so one that was cut off counts too. */
export type TaskLog = Readonly<{
  begun: number
  end: 'none' | 'environment' | 'scored'
  score: number
}>

export const NOT_RUN: TaskLog = Object.freeze({ begun: 0, end: 'none', score: 0 })

/** One more try for a run the environment broke; never one for a result somebody does not like. */
export const MOST_ATTEMPTS = 2

export const mayRun = (log: TaskLog): boolean => log.end !== 'scored' && log.begun < MOST_ATTEMPTS

export const begins = (log: TaskLog): TaskLog =>
  mayRun(log) ? { begun: log.begun + 1, end: 'none', score: 0 } : log

export function ends(log: TaskLog, end: 'environment' | 'scored', score: number): TaskLog {
  if (log.end !== 'none' || log.begun === 0) return log
  return { ...log, end, score: end === 'scored' ? Math.min(1, Math.max(0, score)) : 0 }
}

export type Standing = Readonly<{
  tasks: number
  scored: number
  environment: number
  missing: number
  /** Of every task of the list: one nobody could run counts as not done. */
  strict: number
  /** Of the tasks that ran to a verdict; never the headline, and only beside `strict`. */
  ofScored: number | null
  /** Whether it may be reported at all: no task is left that may still run. */
  complete: boolean
}>

export function standingOf(logs: readonly TaskLog[]): Standing {
  const scored = logs.filter(log => log.end === 'scored')
  const environment = logs.filter(log => log.end !== 'scored' && log.begun >= MOST_ATTEMPTS).length
  const sum = scored.reduce((total, { score }) => total + score, 0)
  return {
    tasks: logs.length,
    scored: scored.length,
    environment,
    missing: logs.length - scored.length - environment,
    strict: logs.length === 0 ? 0 : sum / logs.length,
    ofScored: scored.length === 0 ? null : sum / scored.length,
    complete: logs.length > 0 && !logs.some(mayRun),
  }
}
