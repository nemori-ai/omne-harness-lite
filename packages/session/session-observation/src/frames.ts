import type { JsonValue } from '@omne-harness/json-text'
import {
  projectModelOutputV1,
  type CallState,
  type DispatchProgress,
  type ModelStreamDelta,
  type ModelStreamSnapshot,
} from '@omne-harness/model-contract'
import { SESSION_READINGS, type RunId, type SessionRevision } from '@omne-harness/session-contract'
import type { MovedAt } from './moved-at.ts'

export type StateFrame = Readonly<{
  kind: 'state'
  run: RunId | null
  revision: SessionRevision
  phase: string | null
  attempts: DispatchProgress | null
  target: Readonly<{ projection: 'model-output-v1' }> | null
  moved: MovedAt
}>

export type SessionObservationFrame =
  | StateFrame
  | Readonly<{
      kind: 'snapshot'
      projection: 'model-output-v1'
      value: JsonValue
      anchor: SessionRevision
    }>
  | Readonly<{ kind: 'delta'; projection: 'model-output-v1'; value: JsonValue }>
  | Readonly<{ kind: 'gap'; reason: 'buffer' | 'source-history' }>
  | Readonly<{ kind: 'refreshing' }>

export type SessionObservationEnd = 'refresh-exhausted' | 'denied' | 'unavailable'

export type StateFields = Omit<StateFrame, 'kind'>

// What the observation keeps of the state of the main call.
export type CallView = Readonly<{
  phase: CallState['phase'] | null
  attempts: DispatchProgress | null
}>

export const callViewOf = (state: Pick<CallState, 'phase' | 'attempts'>): CallView => ({
  phase: state.phase,
  attempts: state.attempts ?? null,
})

type Fault = DispatchProgress['last']

function sameFault(a: Fault, b: Fault): boolean {
  if (a === null || b === null) return a === b
  return (
    a.cause === b.cause && a.upstreamStatus === b.upstreamStatus && a.diagnostic === b.diagnostic
  )
}

function sameProgress(a: DispatchProgress | null, b: DispatchProgress | null): boolean {
  if (a === null || b === null) return a === b
  return (
    a.allowed === b.allowed &&
    a.made === b.made &&
    a.notBefore === b.notBefore &&
    sameFault(a.last, b.last)
  )
}

type Frame<K extends 'snapshot' | 'delta'> = Extract<SessionObservationFrame, { kind: K }> | null

export class FrameTranslator {
  #last: StateFields | undefined

  state(fields: StateFields): StateFrame | null {
    const last = this.#last
    if (
      last !== undefined &&
      last.run === fields.run &&
      last.revision === fields.revision &&
      last.phase === fields.phase &&
      sameProgress(last.attempts, fields.attempts) &&
      (last.target === null) === (fields.target === null) &&
      SESSION_READINGS.every(reading => last.moved[reading] === fields.moved[reading])
    )
      return null
    this.#last = fields
    return { kind: 'state', ...fields }
  }

  snapshot(value: ModelStreamSnapshot, anchor: SessionRevision): Frame<'snapshot'> {
    const projected = projectModelOutputV1(value)
    return 'ok' in projected
      ? { kind: 'snapshot', projection: 'model-output-v1', value: projected.ok, anchor }
      : null
  }

  delta(value: ModelStreamDelta, basePhase: CallState['phase']): Frame<'delta'> {
    const projected = projectModelOutputV1(value, basePhase)
    return 'ok' in projected
      ? { kind: 'delta', projection: 'model-output-v1', value: projected.ok }
      : null
  }
}
