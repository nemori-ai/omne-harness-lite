import { readTenantText } from '@omne-harness/public-contract'
import type { WorkspaceAt } from './copies-book.ts'
import type { AttachedPlace, AttachedReader, MentionOpener } from '../ports.ts'
import { isIn } from './change-names.ts'
import { fileOf, landingOf, ROOT } from './file-identity.ts'
import { PART_BYTES, readParts } from './file-parts.ts'
import type { FileAt, FileReads } from './file-reads.ts'
import type { FileOpener } from './open-file.ts'

const has = ({ subdirectory }: AttachedPlace, path: string): boolean =>
  subdirectory === null || isIn(path, subdirectory)

/** One version of a file from its beginning, whichever it has now. */
async function readTo(
  { read }: Pick<FileReads, 'read'>,
  file: FileAt,
  to = Number.POSITIVE_INFINITY,
): Promise<Uint8Array> {
  const first = await read(file, 0, Math.min(PART_BYTES, to))
  if (first.kind !== 'read') throw new Error(first.kind === 'gone' ? '它已经不在了' : first.reason)
  const { version, bytes, part } = first.value
  const range = { from: part.byteLength, to: Math.min(to, bytes), version }
  const rest = await readParts(range, (from, limit) => read(file, from, limit))
  if (rest.kind !== 'read') throw new Error('读到一半它又变了')
  return new Uint8Array(await new Blob([part, rest.bytes] as BlobPart[]).arrayBuffer())
}

/** Opens what was pointed at in a message as it is now: a file beside the session, a directory or a workspace where it
 * stands in the tree of what the session works in, and what a line of work brought in by its record. */
export const mentionOpener = ({
  reads,
  attached,
  open,
  openLanding,
  show,
}: Readonly<{
  reads: Pick<FileReads, 'look' | 'read'>
  attached: () => AttachedReader | undefined
  open: FileOpener
  openLanding: (of: Readonly<{ at: WorkspaceAt; landing: string }>) => Promise<'opened' | 'cannot'>
  /** Whether there is a tree to show it in. */
  show: (session: string, file: FileAt) => boolean
}>): MentionOpener => ({
  async open({ tenant: scope, session, mention }) {
    const tenant = readTenantText(scope)
    const landed = landingOf(mention.identity)
    if (tenant !== undefined && landed !== null) {
      const { workspace, landing } = landed
      return openLanding({ at: { tenant, workspace }, landing })
    }
    const named = fileOf(mention.identity)
    if (tenant === undefined || named === null || named.apart !== null) return 'cannot'
    const { workspace, instance, path } = named
    const at = { tenant, workspace, instance }
    const now = attached()?.read(scope, session)
    const places = now?.kind === 'attached' ? now.places : []
    const here = places.filter(each => each.instance === instance && each.workspace === workspace)
    const looked = path === ROOT ? null : await reads.look({ at, path })
    if (looked?.kind === 'gone') return 'gone'
    if (looked?.kind === 'read' && looked.value.kind !== 'directory') {
      const root = { at, name: here[0]?.name ?? '' }
      const opened = await open(root, path, places.length > 1, { scope, session })
      if (opened.kind !== 'not-opened') return 'opened'
      return opened.isGone ? 'gone' : 'cannot'
    }
    const place = here.find(each => path === ROOT || has(each, path))
    if (place?.standing.kind !== 'usable') return 'gone'
    if (looked?.kind === 'not-read') return 'cannot'
    const top = path === ROOT ? (place.subdirectory ?? ROOT) : path
    return show(session, { at, path: top }) ? 'opened' : 'cannot'
  },
  async copy({ tenant: scope, mention }) {
    const tenant = readTenantText(scope)
    const named = fileOf(mention.identity)
    if (tenant === undefined || named === null || named.apart !== null) return null
    const { workspace, instance, path } = named
    const file = { at: { tenant, workspace, instance }, path }
    const looked = path === ROOT ? null : await reads.look(file)
    if (looked?.kind !== 'read' || looked.value.kind !== 'file') return null
    return {
      name: path.slice(path.lastIndexOf('/') + 1),
      bytes: looked.value.bytes,
      read: to => readTo(reads, file, to),
    }
  },
})
