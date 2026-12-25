import type { InputId, RunTerminal, UndeliveredInput } from '@omne-harness/session-contract'

/** What the driving of one handoff has come to. A process that goes down loses it: every step is recalled when it is made again. */
export type HandoffProgress = Readonly<{
  created: boolean
  /** The inputs that ended, delivered or not, in the order the task has them. */
  ended: readonly InputId[]
  undelivered: readonly UndeliveredInput[]
  /** The attempts since something last went on. */
  tries: number
}>
export type HandedWork = Readonly<{
  forwarded: readonly InputId[]
  outcome?: RunTerminal['outcome']
}>

export type HandoffStep =
  /** The Run that handed off is going: until it ends, what goes along is not settled. */
  | Readonly<{ do: 'wait-for-end' }>
  | Readonly<{ do: 'create' }>
  | Readonly<{ do: 'forward'; input: InputId }>
  | Readonly<{ do: 'settle'; undelivered: readonly UndeliveredInput[] }>

/** What one step came to. There is no answer after which nobody goes on. */
export type HandoffStepEnd =
  | Readonly<{ kind: 'done' }>
  | Readonly<{ kind: 'later' }>
  | Readonly<{ kind: 'undelivered'; reason: UndeliveredInput['reason'] }>

export const BEGUN: HandoffProgress = Object.freeze({
  created: false,
  ended: Object.freeze([]),
  undelivered: Object.freeze([]),
  tries: 0,
})

export function nextHandoffStep(work: HandedWork, progress: HandoffProgress): HandoffStep {
  if (work.outcome === undefined) return { do: 'wait-for-end' }
  if (!progress.created) return { do: 'create' }
  const input = work.forwarded.find(item => !progress.ended.includes(item))
  return input === undefined
    ? { do: 'settle', undelivered: progress.undelivered }
    : { do: 'forward', input }
}

export function afterHandoffStep(
  progress: HandoffProgress,
  step: HandoffStep,
  end: HandoffStepEnd,
): HandoffProgress {
  if (end.kind === 'later') return { ...progress, tries: progress.tries + 1 }
  if (step.do === 'create') return { ...progress, created: true, tries: 0 }
  if (step.do !== 'forward') return progress
  const { input } = step
  const undelivered =
    end.kind === 'done'
      ? progress.undelivered
      : [...progress.undelivered, { input, reason: end.reason }]
  return { created: true, ended: [...progress.ended, input], undelivered, tries: 0 }
}

/** How long until the next attempt: longer each time, up to a ceiling, and never the last one. */
export const handoffWait = (
  tries: number,
  { initialMs, maxMs }: Readonly<{ initialMs: number; maxMs: number }>,
): number => Math.min(maxMs, initialMs * 2 ** Math.min(Math.max(tries - 1, 0), 30))
