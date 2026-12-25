import type { Outcome as DrbOutcome, Refusal } from '@omne-harness/drb-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolPrimitiveFailure } from '@omne-harness/tool-contract/provider'
import type { DrbCommandName } from './protocol.ts'

/** The text of a completed call, or why it failed. */
export type Answer = Outcome<string, ToolPrimitiveFailure>

export const completed = (command: DrbCommandName, value: unknown): Answer =>
  succeed(`done DRB ${command}\n${JSON.stringify(value)}`)

/** A refusal of DRB as one paragraph the model reads: what, why, what to do next, and the facts that go with it. */
export function refusedText(refusal: Refusal): string {
  const detail = refusal.detail === undefined ? '' : ` Detail: ${JSON.stringify(refusal.detail)}`
  return `refused ${refusal.code}: ${refusal.reason}. Next: ${refusal.next}.${detail}`
}

export const refused = (refusal: Refusal): Answer =>
  fail({ kind: 'invalid', reason: refusedText(refusal) })

const operationOf = (command: DrbCommandName) => `DRB.${command}`

export const unavailable = (command: DrbCommandName, why: string): Answer =>
  fail({
    kind: 'unavailable',
    operation: operationOf(command),
    reason: `cannot be answered now: ${why}`,
  })

const NOT_KNOWN: Readonly<Partial<Record<DrbCommandName, string>>> = {
  do: 'it is not known whether the call was made or how it ended. Do not do it under a new request: the same operation with the same request recalls that call and never sends it twice; history shows the call it led to',
  create:
    'it is not known whether the DRB was made. create with the same request recalls it and does not make a second one',
  derive:
    'it is not known whether the DRB was made. derive with the same request recalls it and does not make a second one',
  adjust:
    'it is not known whether this took effect; show without drb, or your next step, tells what is attached',
  handoff:
    'it is not known whether the handoff arrived. handoff with the same request is taken once',
  note: 'it is not known whether the remark was recorded. history kinds ["note"] shows it; note with the same request records it once',
}
const NOT_KNOWN_ELSE = 'it is not known whether this took effect; show tells how it stands now'

export const unknown = (command: DrbCommandName): Answer =>
  fail({
    kind: 'unknown',
    operation: operationOf(command),
    reason: NOT_KNOWN[command] ?? NOT_KNOWN_ELSE,
  })

/** What DRB answered, as the result of the call. A refusal and a missing basis are failures; unknown stays unknown. */
export function answered<T>(
  command: DrbCommandName,
  outcome: DrbOutcome<T>,
  shown: (value: T) => unknown,
): Answer {
  switch (outcome.kind) {
    case 'done':
      return completed(command, shown(outcome.value))
    case 'refused':
      return refused(outcome.refusal)
    case 'basis-unavailable':
      return unavailable(command, outcome.reason)
    case 'unknown':
      return unknown(command)
  }
}

const SERVICES_THREW = 'the DRB services did not answer'

/** A read that throws has no basis. */
export async function reading<T>(
  command: DrbCommandName,
  call: () => Promise<DrbOutcome<T>>,
  shown: (value: T) => unknown,
): Promise<Answer> {
  try {
    return answered(command, await call(), shown)
  } catch {
    return unavailable(command, SERVICES_THREW)
  }
}

/** A write that throws has an unknown result. */
export async function writing<T>(
  command: DrbCommandName,
  call: () => Promise<DrbOutcome<T>>,
  shown: (value: T) => unknown,
): Promise<Answer> {
  try {
    return answered(command, await call(), shown)
  } catch {
    return unknown(command)
  }
}
