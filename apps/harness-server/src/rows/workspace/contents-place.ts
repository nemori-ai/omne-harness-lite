import type { BigIntStats } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import {
  pathSegments,
  type ContentsAnswer,
  type ContentsAt,
  type FileRefusal,
} from '@omne-harness/workspace-contract'

export type Unread = Exclude<ContentsAnswer<never>, { kind: 'read' }>
export type Met = Readonly<{ kind: 'met'; path: string; stat: BigIntStats }>

export const ABSENT = Object.freeze({ kind: 'absent' as const })
export const REPLACED = Object.freeze({ kind: 'replaced' as const })
export const refused = (reason: FileRefusal) => ({ kind: 'refused', reason }) as const
export const unavailable = (diagnostic: string) => ({ kind: 'unavailable', diagnostic }) as const

const codeOf = (error: unknown): string => String((error as NodeJS.ErrnoException).code)

export function unreadOf(error: unknown): Unread {
  const code = codeOf(error)
  if (code === 'ENOENT' || code === 'ENOTDIR') return ABSENT
  return code === 'EACCES' || code === 'EPERM' ? refused('no-access') : unavailable(code)
}

const statAt = (path: string): Promise<BigIntStats | Unread> =>
  lstat(path, { bigint: true }).catch(unreadOf)

const isUnread = (found: BigIntStats | Unread): found is Unread => 'kind' in found

/** On Windows these would end a segment or name a stream, so no entry has them. */
const isForeign = (segment: string) => process.platform === 'win32' && /[\\:]/u.test(segment)

/** What is at the place now, one name at a time from the root, so nothing past a link is looked at.
 *  It gives the reason of a refusal; what may be read is held by the file facility. */
export async function meet(at: ContentsAt): Promise<Met | Unread> {
  const root = await statAt(at.root)
  if (isUnread(root)) return root.kind === 'absent' ? REPLACED : root
  if (`${root.dev}:${root.ino}` !== at.rootIdentity) return REPLACED
  let path = at.root
  let stat = root
  for (const segment of pathSegments(at.path)) {
    if (isForeign(segment)) return refused('bad-path')
    if (stat.isSymbolicLink()) return refused('through-link')
    if (!stat.isDirectory()) return ABSENT
    path = join(path, segment)
    const next = await statAt(path)
    if (isUnread(next)) return next
    if (next.dev !== root.dev) return refused('other-volume')
    stat = next
  }
  return { kind: 'met', path, stat }
}
