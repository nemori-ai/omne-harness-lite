import { advanceJob, type JobEvent, type JobFacts } from '../src/dispatch/job.ts'

let job: JobFacts = {
  state: 'accepted',
  stopState: 'none',
  executionRef: null,
  outcome: null,
  reason: null,
}
let stopWasConfirmed = false
let steps = 0

const apply = (event: JobEvent) => {
  if (steps >= 6) return
  const res = advanceJob(job, event)
  if (res.kind !== 'move') return
  steps += 1
  job = res.next
  if (job.stopState === 'confirmed') stopWasConfirmed = true
}

export const doStartIntent = () => apply({ kind: 'startIntent' })
export const doTaken = (running: boolean) => apply({ kind: 'taken', executionRef: 'ex1', running })
export const doCancel = () => apply({ kind: 'cancel' })
export const doStopSent = () => apply({ kind: 'stopSent' })
export const doStopConfirmed = () => apply({ kind: 'stopConfirmed' })
export const doStopUnknown = () => apply({ kind: 'stopUnknown' })
export const doEnded = (report: 'succeeded' | 'failed' | 'stopped') =>
  apply({ kind: 'ended', report, result: true, reason: 'r' })

export const invStopConfirmedIsPermanent = () => !stopWasConfirmed || job.stopState === 'confirmed'
