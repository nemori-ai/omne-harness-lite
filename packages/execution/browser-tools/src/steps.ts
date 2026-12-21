import type { ActReport } from '@omne-harness/browser-contract'

/** Whether an act did every one of its steps: it stops at the first that does not happen. */
export const everyStepDone = (report: ActReport, steps: number): boolean =>
  report.outcomes.length === steps && report.outcomes.every(outcome => outcome.kind === 'done')
