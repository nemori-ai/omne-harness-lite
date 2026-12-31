import type { EgressDoor } from '@omne-harness/egress-proxy'
import type {
  CommandOutcome,
  ConfinementReport,
  ProcessHandle,
} from '@omne-harness/execution-environment-contract'
import type { Ready } from './confining.ts'

const nothingMet: ConfinementReport = Object.freeze({
  reached: [],
  unreached: [],
  refused: [],
  local: [],
  denied: { kind: 'not-observed' },
  missing: [],
} as const)

const LISTED = 50
const DOWN = 'the way out went down while this ran, so what is told of connections is not all'

const isDone = (outcome: CommandOutcome) =>
  outcome.kind === 'completed' && outcome.exit.kind === 'code' && outcome.exit.code === 0

/** What one execution met since the last one was told. */
export async function reportOf(
  door: EgressDoor | undefined,
  {
    confined,
    local,
    missing,
  }: Pick<Extract<Ready, { kind: 'ready' }>, 'confined' | 'local' | 'missing'>,
  outcome: CommandOutcome,
): Promise<ConfinementReport> {
  const [told, denied] = await Promise.all([door?.report(), confined.denied(!isDone(outcome))])
  const { reached, unreached, refused, lost } = told ?? { ...nothingMet, lost: undefined }
  const what = denied.kind === 'seen' ? denied.what : []
  const isMore = [reached, unreached, refused, what].some(({ length }) => length > LISTED)
  return {
    ...nothingMet,
    reached: reached.slice(0, LISTED),
    unreached: unreached.slice(0, LISTED),
    refused: refused.slice(0, LISTED),
    local,
    denied: denied.kind === 'seen' ? { ...denied, what: what.slice(0, LISTED) } : denied,
    missing: lost === true ? [...missing, DOWN] : missing,
    ...(isMore ? { more: true } : {}),
  }
}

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
    async *[Symbol.asyncIterator]() {},
  },
  outputPolicy: { maxBufferedBytes: 0, maxChunkBytes: 0, overflow: 'discard' },
  result: Promise.resolve(notRun(why)),
  stop: () => Promise.resolve('confirmed'),
})
