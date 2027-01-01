import type { LongRunOutcome, LongRunRefusal } from '@omne-harness/long-run-contract'
import type { NotWritten } from './store.ts'

export const UNAVAILABLE = { kind: 'basis-unavailable' } as const
export const UNKNOWN = { kind: 'unknown' } as const
export const refused = (reason: LongRunRefusal) => ({ kind: 'refused', reason }) as const
export const done = <T>(value: T, recalled = false) => ({ kind: 'done', value, recalled }) as const

export type NoBasis = Extract<LongRunOutcome<never>, { kind: 'basis-unavailable' }>
export const notWritten = ({ said, lasting }: NotWritten): NoBasis => ({
  ...UNAVAILABLE,
  ...(said === undefined ? {} : { said }),
  ...(lasting === true ? { lasting } : {}),
})
