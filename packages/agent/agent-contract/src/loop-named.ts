import type { LoopData, LoopIssueTarget } from './loop-record.ts'

const isRecord = (value: LoopData | undefined): value is Readonly<{ [key: string]: LoopData }> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A call of a model by its name that a loop makes for itself: the command its target records (without one, the target is the model call of the conversation) and the fields its node gave. */
export type LoopNamedCall = Readonly<{
  command: NonNullable<Extract<LoopIssueTarget, { kind: 'model' }>['named']>
  fields: Readonly<Record<string, LoopData>>
}>

type Target = Readonly<{ kind: string; named?: LoopNamedCall['command'] }>

/** The named call a recorded call is: its target says the command, its request holds the fields. Null: it is none. */
export function loopNamedCallOf(
  target: Target,
  request: LoopData | undefined,
): LoopNamedCall | null {
  if (target.kind !== 'model' || target.named === undefined) return null
  return {
    command: target.named,
    fields: isRecord(request) ? request : {},
  }
}
