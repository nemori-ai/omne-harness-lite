import { begins, ends, mayRun, NOT_RUN, standingOf, type TaskLog } from '../record.ts'

/** Two tasks, a runner that may be stopped anywhere and started again, and an environment that breaks. */
let logs: readonly TaskLog[] = [NOT_RUN, NOT_RUN]
let running: 0 | 1 | null = null
let verdicts = [0, 0]
let changed = false

const put = (at: number, log: TaskLog) => {
  const was = logs[at] as TaskLog
  if (was.end === 'scored' && log !== was) changed = true
  logs = logs.map((each, index) => (index === at ? log : each))
}

export const doBegin = (at: 0 | 1) => {
  if (running !== null || !mayRun(logs[at] as TaskLog)) return
  running = at
  put(at, begins(logs[at] as TaskLog))
}

export const doEnd = (end: 'environment' | 'scored', score: 0 | 1) => {
  if (running === null) return
  put(running, ends(logs[running] as TaskLog, end, score))
  if (end === 'scored') verdicts = verdicts.map((n, at) => (at === running ? n + 1 : n))
  running = null
}

/** The runner is killed: what it was at has begun and has no end. */
export const doStop = () => {
  running = null
}

export const invAVerdictStands = () => !changed && verdicts.every(n => n <= 1)
export const invTwoTriesAtMost = () => logs.every(({ begun }) => begun <= 2)
export const invEveryTaskIsCounted = () => {
  const { tasks, scored, environment, missing, strict, ofScored } = standingOf(logs)
  return tasks === 2 && scored + environment + missing === tasks && (ofScored ?? 0) >= strict
}
export const invCompleteMeansNothingLeft = () =>
  !standingOf(logs).complete || (standingOf(logs).missing === 0 && !logs.some(mayRun))
