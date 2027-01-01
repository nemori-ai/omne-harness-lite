import { execFileSync } from 'node:child_process'

const asks = (...words: string[]) =>
  execFileSync('/usr/bin/lsappinfo', words, { encoding: 'utf8' }).trim()
/** What the system says of the application in front. macOS 14 leaves out a part of the name that it then asks for itself. */
const told = (what: 'name' | 'pid') =>
  asks('info', '-only', what, asks('front').replace(/-(?!0x)/u, '-0x'))
export const nameInFront = () => told('name')
/** One version of the system puts spaces about the sign, and another does not. */
export const pidInFront = () => Number(/pid"?\s*=\s*(\d+)/u.exec(told('pid'))?.[1])
