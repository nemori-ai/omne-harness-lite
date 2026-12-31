import type { GoalRefusal, Outcome } from '@omne-harness/goal-contract'
import type { NotWritten } from './store.ts'

export type Answer<T> = Outcome<T, GoalRefusal>
export const UNAVAILABLE = { kind: 'basis-unavailable' } as const
export const UNKNOWN = { kind: 'unknown' } as const
export const refused = (reason: GoalRefusal) => ({ kind: 'refused', reason }) as const
export const done = <T>(value: T, recalled = false) => ({ kind: 'done', value, recalled }) as const

export const notWritten = ({ said, lasting }: NotWritten) => ({
  ...UNAVAILABLE,
  ...(said === undefined ? {} : { said }),
  ...(lasting === true ? { lasting } : {}),
})
