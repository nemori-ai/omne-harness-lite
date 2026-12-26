import { constants } from 'node:os'

/** Node has a name for most of them only. */
const names = new Map<number, string>([
  [107, 'ENOTCAPABLE'],
  ...Object.entries(constants.errno).map(([name, number]) => [number, name] as const),
])

export const withCode = (code: string, message = code) =>
  Object.assign(new Error(message), { code })

export const errnoError = (errno: number, call: string) =>
  withCode(names.get(errno) ?? `ERRNO_${errno}`, `${call} failed with errno ${errno}`)
