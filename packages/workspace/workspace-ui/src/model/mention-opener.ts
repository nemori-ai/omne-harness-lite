import { readTenantText } from '@omne-harness/public-contract'
import type { AttachedPlace, AttachedReader, MentionOpener } from '../ports.ts'
import { isIn } from './change-names.ts'
import { fileOf, ROOT } from './file-identity.ts'
import type { FileAt, FileReads } from './file-reads.ts'
import type { FileOpener } from './open-file.ts'

const has = ({ subdirectory }: AttachedPlace, path: string): boolean =>
  subdirectory === null || isIn(path, subdirectory)

/** Opens what was pointed at in a message as it is now: a file beside the session, a directory or a workspace where it
 * stands in the tree of what the session works in. */
export const mentionOpener = ({
  look,
  attached,
  open,
  show,
}: Readonly<{
  look: FileReads['look']
  attached: () => AttachedReader | undefined
  open: FileOpener
  /** Whether there is a tree to show it in. */
  show: (session: string, file: FileAt) => boolean
}>): MentionOpener => ({
  async open({ tenant: scope, session, mention }) {
    const tenant = readTenantText(scope)
    const named = fileOf(mention.identity)
    if (tenant === undefined || named === null || named.apart !== null) return 'cannot'
    const { workspace, instance, path } = named
    const at = { tenant, workspace, instance }
    const now = attached()?.read(scope, session)
    const places = now?.kind === 'attached' ? now.places : []
    const here = places.filter(each => each.instance === instance && each.workspace === workspace)
    const looked = path === ROOT ? null : await look({ at, path })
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
})
