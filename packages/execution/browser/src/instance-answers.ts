import type { PageEvent, StepOutcome, TabHold } from '@omne-harness/browser-contract'
import { Stopped } from './backend.ts'
import type {
  InstanceAnswer,
  InstanceRefusal,
  SecretAnswer,
  SecretRefusal,
} from './instance-types.ts'

export const done = <T>(value: T): InstanceAnswer<T> => ({ kind: 'done', value })
export const rejected = (reason: InstanceRefusal, why?: string): InstanceAnswer<never> =>
  why === undefined ? { kind: 'rejected', reason } : { kind: 'rejected', reason, why }
export const UNKNOWN: InstanceAnswer<never> = { kind: 'unknown' }
export const heldAnswer = (hold: TabHold) =>
  rejected('conflict', hold.locked ? 'the person locked the tab' : 'the person has the tab')
export const USED: PageEvent = { kind: 'person-used' }
export const NOT_OPENED: PageEvent = { kind: 'not-opened' }
export const unread = (error: unknown): null => {
  if (error instanceof Stopped) return null
  throw error
}
export const stoppedStep = (error: unknown): StepOutcome => {
  if (error instanceof Stopped) return refused('stopped')
  throw error
}
export const MOVED: StepOutcome = { kind: 'refused', reason: 'moved', candidates: [] }
export const refused = (
  reason: SecretRefusal | 'no-shot' | 'off-shot' | 'unsuitable' | 'stopped',
): StepOutcome => ({
  kind: 'refused',
  reason,
  candidates: [],
})

export const NO_SECRET: SecretAnswer = { kind: 'refused', reason: 'no-secret' }
