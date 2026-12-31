import type { NotWritten } from './store.ts'

export const UNAVAILABLE = { kind: 'basis-unavailable' } as const

export const notWritten = ({ said, lasting }: NotWritten) => ({
  ...UNAVAILABLE,
  ...(said === undefined ? {} : { said }),
  ...(lasting === true ? { lasting } : {}),
})
