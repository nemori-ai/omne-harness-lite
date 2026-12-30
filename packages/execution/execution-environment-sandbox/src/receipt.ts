import type {
  CommandOutcome,
  ConfinementReport,
  ProcessHandle,
} from '@omne-harness/execution-environment-contract'

export const nothingMet: ConfinementReport = Object.freeze({
  reached: [],
  unreached: [],
  refused: [],
  local: [],
  denied: { kind: 'not-observed' },
  missing: [],
} as const)

const NO_OUTPUT: CommandOutcome['output'] = {
  mode: 'separate',
  stdout: { observedBytes: 0, discardedBytes: 0 },
  stderr: { observedBytes: 0, discardedBytes: 0 },
}

/** The execution did not take place, and why: a sandbox that cannot be made is never done without. */
export const notRun = (
  why: string,
  output: CommandOutcome['output'] = NO_OUTPUT,
): CommandOutcome => ({
  kind: 'failed',
  reason: 'unavailable',
  observedDurationMs: 0,
  output,
  confinement: { ...nothingMet, missing: [why] },
})

/** A handle to an execution that ended before it began. */
export const neverStarted = (id: string, generation: string, why: string): ProcessHandle => ({
  process: { id, generation },
  outputMode: 'separate',
  output: {
    // eslint-disable-next-line require-yield -- it has none
    async *[Symbol.asyncIterator]() {},
  },
  outputPolicy: { maxBufferedBytes: 0, maxChunkBytes: 0, overflow: 'discard' },
  result: Promise.resolve(notRun(why)),
  stop: () => Promise.resolve('confirmed'),
})
