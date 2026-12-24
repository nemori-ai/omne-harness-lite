import { ends, NOT_RUN, type TaskLog } from '../record.ts'

/** Runs a task again whenever its verdict was not a pass, as `--resume` once did: the best of several is kept. */
let log: TaskLog = NOT_RUN
let verdicts = 0

export const doRun = (score: 0 | 1) => {
  if (log.score === 1 || verdicts >= 3) return
  log = ends({ begun: 1, end: 'none', score: 0 }, 'scored', score)
  verdicts += 1
}

export const invNegativeControlDetectsASecondVerdict = () => verdicts <= 1
