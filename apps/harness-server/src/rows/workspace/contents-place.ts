import type { BigIntStats } from 'node:fs'
import { lstat, realpath } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import {
  pathBelow,
  pathSegments,
  relativePath,
  ROOT_PATH,
  type ContentsAnswer,
  type ContentsAt,
  type FileRefusal,
  type RelativePath,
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

/** What cannot be met, and a link, which is not followed, is named below the directory that holds it. */
export async function spelledOnDisk(at: ContentsAt): Promise<ContentsAnswer<RelativePath>> {
  const met = await meet(at)
  if (met.kind === 'replaced' || met.kind === 'unavailable') return met
  if (met.kind === 'met' && !met.stat.isSymbolicLink()) {
    const real = await Promise.all([realpath(at.root), realpath(met.path)]).catch(() => null)
    if (real === null) return unavailable('changing')
    const below = relative(...real)
    const path = below === '' ? ROOT_PATH : relativePath(below.split(sep).join('/'))
    return path === null ? refused('through-link') : { kind: 'read', value: path }
  }
  const segments = pathSegments(at.path)
  const name = segments.at(-1)
  if (name === undefined) return met.kind === 'met' ? refused('is-link') : met
  const above = (segments.slice(0, -1).join('/') || ROOT_PATH) as RelativePath
  const directory = await spelledOnDisk({ ...at, path: above })
  return directory.kind === 'read'
    ? { kind: 'read', value: pathBelow(directory.value, name) }
    : directory
}
