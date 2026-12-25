import type { SessionId } from '@omne-harness/session-contract'

/** The place before the first entry of a session: every entry comes after it. */
const BEFORE_ALL = '0'

/** A place in the history of a line of work: an entry of one of its sessions, or null before the first entry of that session. */
export type Position = Readonly<{ session: SessionId; entry: string | null }>

/** A place as goals keep it. Only here it is put together and taken apart. */
export const encodePosition = ({ session, entry }: Position): string =>
  `${session}#${entry ?? BEFORE_ALL}`

/** The place a text names, or null when it names none. */
export function decodePosition(text: string): Position | null {
  const cut = text.lastIndexOf('#')
  const [session, entry] = [text.slice(0, cut), text.slice(cut + 1)]
  if (cut < 1 || entry === '') return null
  return { session: session as SessionId, entry: entry === BEFORE_ALL ? null : entry }
}
