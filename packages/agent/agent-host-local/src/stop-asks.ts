import type { AgentClock, Failure } from '@omne-harness/agent-contract'

/** Time for a commit to land or a read to work again. What stays longer is not handed over by asking, and the rows that
 *  stop after this one need the rest of the deadline. */
export const ASK_AGAIN_MS = 1500
const FIRST_WAIT_MS = 25
const LONGEST_WAIT_MS = 400

/** Nothing when the instance drained. */
export type StopAnswer = Readonly<{ why: string; final: boolean }> | undefined

const FINAL: ReadonlySet<Failure['kind']> = new Set([
  'denied',
  'invalid',
  'conflict',
  'unsupported',
])
export const isFinal = (failure: Failure): boolean => FINAL.has(failure.kind)

export type StopAsks = Readonly<{
  clock: AgentClock
  ask(): Promise<StopAnswer>
  signal: AbortSignal
  reached: Promise<'deadline'>
  /** Milliseconds until the signal, when the caller knows. */
  left: (() => number) | undefined
}>

const told = (why: string, asked: number): string => `${why}; asked ${String(asked)} time(s)`

/** True once the clock has gone on by `ms`; false when `signal` aborts first, and at once when the clock cannot tell. */
async function passed(clock: AgentClock, ms: number, signal: AbortSignal): Promise<boolean> {
  try {
    const now = await clock.now()
    if ('failure' in now) return false
    const waited = await clock.waitUntil(new Date(Date.parse(now.ok) + ms).toISOString(), signal)
    return 'ok' in waited && waited.ok === 'elapsed'
  } catch {
    return false
  }
}

/** Answers why the instance did not drain. */
export async function askedToStop(input: StopAsks): Promise<string | undefined> {
  const { clock, signal, reached, left } = input
  const first = await Promise.race([input.ask(), reached])
  if (first === 'deadline') return told('quiesce gave no answer before the deadline', 1)
  if (first === undefined || first.final) return first && told(first.why, 1)
  const done = new AbortController()
  const until = AbortSignal.any([signal, done.signal])
  const span = Math.min(ASK_AGAIN_MS, left === undefined ? ASK_AGAIN_MS : left() / 2)
  const over = Promise.race([reached, passed(clock, span, until).then(() => 'over' as const)])
  let { why } = first
  let asked = 1
  try {
    for (let wait = FIRST_WAIT_MS; ; wait = Math.min(wait * 2, LONGEST_WAIT_MS)) {
      const waited = await Promise.race([over, passed(clock, wait, until)])
      if (waited !== true) return told(why, asked)
      asked += 1
      const answer = await Promise.race([input.ask(), over])
      if (answer === undefined) return undefined
      if (typeof answer === 'string') return `${told(why, asked)}, the last without an answer`
      why = answer.why
      if (answer.final) return told(why, asked)
    }
  } finally {
    done.abort()
  }
}
