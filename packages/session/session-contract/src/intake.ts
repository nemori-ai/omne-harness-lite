import type { SessionEntryKind } from './entries.ts'
import type { SessionFailure } from './faces.ts'
import type { InputId } from './identity.ts'
import type { RoutedInput, WorkSnapshot } from './values.ts'

export type SessionIntakeLimits = Readonly<{
  maxPendingInputs: number
  maxInputBytes: number
}>

export const DEFAULT_SESSION_INTAKE_LIMITS: SessionIntakeLimits = Object.freeze({
  maxPendingInputs: 64,
  maxInputBytes: 1048576,
})

/** How many inputs that ride may wait: a Run starts from all of them at once. The sender keeps what comes after. */
export const MAX_RIDING_INPUTS = 1000

export function sessionIntakeLimits(
  value: SessionIntakeLimits = DEFAULT_SESSION_INTAKE_LIMITS,
): SessionIntakeLimits {
  for (const key of ['maxPendingInputs', 'maxInputBytes'] as const)
    if (!Number.isSafeInteger(value[key]) || value[key] < 1)
      throw new TypeError(`${key} must be a positive safe integer`)
  return Object.freeze({
    maxPendingInputs: value.maxPendingInputs,
    maxInputBytes: value.maxInputBytes,
  })
}

export function sessionInputBytes(value: Extract<RoutedInput, { kind: 'ordinary' }>): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength
}

export function judgeSessionIntake(
  pending: number,
  value: Extract<RoutedInput, { kind: 'ordinary' }>,
  limits: SessionIntakeLimits,
): Extract<SessionFailure, { kind: 'limited' }> | null {
  if (sessionInputBytes(value) > limits.maxInputBytes)
    return { kind: 'limited', resource: 'input-bytes', limit: limits.maxInputBytes }
  if (pending >= limits.maxPendingInputs)
    return { kind: 'limited', resource: 'pending-inputs', limit: limits.maxPendingInputs }
  return null
}

export function pendingIntakeCount(
  snapshot: Pick<WorkSnapshot, 'pending' | 'handed' | 'uncountedInputs'>,
): number {
  const uncounted = new Set([...snapshot.handed, ...(snapshot.uncountedInputs ?? [])])
  return snapshot.pending.reduce((count, input) => count + Number(!uncounted.has(input)), 0)
}

/** An input that rides counts toward no budget of the tenant; how many wait is bounded all the same. */
export function judgeRiding({
  pending,
  ridingInputs,
}: Pick<WorkSnapshot, 'pending' | 'ridingInputs'>): Extract<
  SessionFailure,
  { kind: 'limited' }
> | null {
  const waiting = new Set(pending)
  return (ridingInputs ?? []).filter(input => waiting.has(input)).length < MAX_RIDING_INPUTS
    ? null
    : { kind: 'limited', resource: 'pending-inputs', limit: MAX_RIDING_INPUTS }
}

/** The inputs of a taken batch the model has not been shown since its last reply. */
export function inputsToDeliver(
  snapshot: Pick<WorkSnapshot, 'deliveredTail'>,
  ordered: readonly InputId[],
): readonly InputId[] {
  const shown = new Set(snapshot.deliveredTail ?? [])
  return ordered.filter(input => !shown.has(input))
}

type TailEntry =
  | Readonly<{ kind: 'message.delivered'; input: InputId }>
  | Readonly<{ kind: Exclude<SessionEntryKind, 'message.delivered'> }>

export function tailAfter(tail: readonly InputId[], entry: TailEntry): readonly InputId[] {
  if (entry.kind === 'message.delivered') return [...tail, entry.input]
  return entry.kind === 'message.assistant' || entry.kind === 'session.opened' ? [] : tail
}

export function stillUnanswered(
  tail: readonly InputId[],
  ordered: readonly InputId[],
): readonly InputId[] {
  return ordered.filter(input => tail.includes(input))
}

/** The batch a Run starts from: every pending input not held back, when one of them wakes. */
export function runStartInputs(
  snapshot: Pick<WorkSnapshot, 'pending' | 'quietInputs' | 'deferredInputs'> | null | undefined,
): readonly InputId[] {
  if (snapshot === null || snapshot === undefined || wakingInputs(snapshot).length === 0) return []
  const held = heldBack(snapshot)
  return snapshot.pending.filter(input => !held.has(input))
}

/** The pending inputs that can start a Run; a quiet one goes in with a batch another input opens. */
export function wakingInputs(
  snapshot: Pick<WorkSnapshot, 'pending' | 'quietInputs' | 'deferredInputs'>,
): readonly InputId[] {
  const quiet = new Set([...(snapshot.quietInputs ?? []), ...heldBack(snapshot)])
  return snapshot.pending.filter(input => !quiet.has(input))
}

/** The pending inputs held back until a Run ends: none of them goes into any Run yet. */
export function heldBack(snapshot: Pick<WorkSnapshot, 'deferredInputs'>): ReadonlySet<InputId> {
  return new Set((snapshot.deferredInputs ?? []).map(held => held.input))
}
