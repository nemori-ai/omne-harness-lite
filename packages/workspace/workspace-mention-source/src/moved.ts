import type { Access } from '@omne-harness/legal-identity'
import {
  CHANGE_BOUNDS,
  relativePath,
  type ChangedFile,
  type FileAt,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import type { MentionPorts } from './ports.ts'
import type { Reach } from './reach.ts'

type Changes<P> = ReturnType<MentionPorts<P>['changes']>

const PAGES_READ = 40

const carried = (path: string, from: string): string | null =>
  path === from ? '' : path.startsWith(`${from}/`) ? path.slice(from.length) : null

/** Where a file is after a change, that was at `start` once and at `now` before it. */
function follow(start: string, now: string | null, change: ChangedFile): string | null {
  if (change.kind !== 'moved')
    return change.kind === 'written' && change.path === start ? null : now
  const again = carried(start, change.from)
  if (again !== null) return `${change.path}${again}`
  const on = now === null ? null : carried(now, change.from)
  return on === null ? now : `${change.path}${on}`
}

/** Where the records say it was moved to, if it is there. Only what was moved by a file tool or by hand here is on record. */
export async function movedFrom<P>(
  { changes, files }: Pick<Reach<P>, 'files'> & Readonly<{ changes: Changes<P> }>,
  given: Access<P> & Readonly<{ signal: AbortSignal }>,
  at: FileAt,
): Promise<RelativePath | null> {
  if (changes === undefined) return null
  let now: string | null = null
  let after = 0
  for (let page = 0; page < PAGES_READ && !given.signal.aborted; page++) {
    const read = await changes.since(given, at, after, CHANGE_BOUNDS.page)
    if (read.kind !== 'read') return null
    for (const change of read.changes)
      for (const file of change.files) now = follow(at.path, now, file)
    if (read.isAll) break
    after = read.position
  }
  const path = now === null ? null : relativePath(now)
  if (path === null) return null
  const looked = await files.look(given, { ...at, path })
  return looked.kind === 'read' && looked.value.kind !== 'link' ? path : null
}
