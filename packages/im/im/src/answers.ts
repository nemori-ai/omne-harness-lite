import type { ImRefusal } from '@omne-harness/im-contract'

export const UNAVAILABLE = { kind: 'unavailable' } as const
export const done = <T>(value: T) => ({ kind: 'done', value }) as const
export const refused = (reason: ImRefusal) => ({ kind: 'refused', reason }) as const
