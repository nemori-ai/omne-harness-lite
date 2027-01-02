import type {
  ControlRecord,
  InterruptionCause,
  ToolControl,
  ToolTerminal,
} from '@omne-harness/tool-contract'

/** Where the call that asked for an outcome stands: it still runs, it answered, it was stopped or withdrawn, or it broke off: on its own, for a new message, at its limit, or with its records gone. */
export type AskerEnd = 'runs' | 'answered' | 'stopped' | 'broke-off'

export function endOf(
  terminal: ToolTerminal['kind'],
  by: ToolControl['kind'] | undefined,
): Exclude<AskerEnd, 'runs'> {
  if (terminal === 'completed') return 'answered'
  return by === 'stop' || by === 'withdraw' ? 'stopped' : 'broke-off'
}

/** The place a target is registered in: nobody came yet, a target took it, or it is sealed for good. */
export type Place = 'open' | 'taken' | 'sealed'

/** What the asker does before it is past bringing the outcome back: seals a place no target took, brings back what is saved, or marks that it left. */
export function leavingOf(at: Readonly<{ place: Place; saved: boolean; marked: boolean }>) {
  if (at.place === 'open') return 'seal' as const
  if (at.place === 'sealed') return 'sealed' as const
  if (at.saved) return 'bring-it-back' as const
  return at.marked ? ('left' as const) : ('mark' as const)
}

/** What whoever saves the outcome does: an asker that no longer runs, or left, brings back nothing saved only now, so the outcome is told before it is saved. */
export function savingOf(at: Readonly<{ marked: boolean; asker: AskerEnd; teller: boolean }>) {
  const past = at.marked || at.asker !== 'runs'
  if (!past) return 'save' as const
  if (at.teller) return 'tell-first' as const
  return at.marked ? ('later' as const) : ('save' as const)
}

type Asked = Pick<ControlRecord, 'operation' | 'intent' | 'progress'>
const isStop = ({ intent, progress }: Asked): boolean =>
  intent.kind !== 'background' && progress.kind !== 'rejected'
export const isStopAsked = (controls: readonly Asked[]): boolean =>
  controls.some(asked => asked.intent.kind === 'stop' && isStop(asked))
const settledIt =
  (cause: InterruptionCause) =>
  ({ operation, intent }: Asked): boolean =>
    cause.kind === 'control'
      ? operation === cause.operation
      : cause.kind === 'foreground-limit' &&
        intent.kind === 'background' &&
        intent.otherwise === 'stop'

/** The control a call ended by. Controls are kept in the order they were taken: a stop from before what settled the call stands over it. */
export function endingControl<C extends Asked>(
  cause: InterruptionCause | undefined,
  controls: readonly C[],
): C | undefined {
  if (cause === undefined) return undefined
  const at = controls.findIndex(settledIt(cause))
  const settling = controls[at]
  if (settling?.intent.kind !== 'background') return settling
  return controls.slice(0, at).find(isStop) ?? (cause.kind === 'control' ? settling : undefined)
}

export const isWaking = (
  at: Readonly<{ asker: AskerEnd; answered: boolean; targetStopped: boolean }>,
): boolean => !at.targetStopped && (at.asker !== 'stopped' || at.answered)

/** One outcome of one call, however often and by whomever it is told. */
export const outcomeRequest = (call: string, result: string): string =>
  `tool-outcome/${call}/${result}`
