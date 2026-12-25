import type { Access } from '@omne-harness/legal-identity'
import {
  FILE_PAGES,
  reason,
  relativePath,
  type ContentsAnswer,
  type ContentsAt,
  type FileAt,
  type FileRefusal,
  type FilesAnswer,
  type WorkspaceContents,
  type WorkspaceFiles,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import { unavailable } from './gate.ts'

const refused = (why: FileRefusal) => ({ kind: 'refused', reason: why }) as const
const INSTANCE_REPLACED = { kind: 'instance-unavailable', reason: reason('replaced') } as const

/** Asking for more than one answer holds gives a full answer; only what is no number of things is refused. */
function withinPage(asked: number | undefined, most: number): number | null {
  if (asked === undefined) return most
  return Number.isSafeInteger(asked) && asked > 0 ? Math.min(asked, most) : null
}

const isOffset = (value: number) => Number.isSafeInteger(value) && value >= 0

export type FilesDependencies<P> = Readonly<{
  instances: Pick<WorkspaceInstances<P>, 'verify'>
  contents: WorkspaceContents
}>

export function createFiles<P>({ instances, contents }: FilesDependencies<P>): WorkspaceFiles<P> {
  /** Verified at every call: an answer given earlier is never a permit. */
  async function reach<T>(
    access: Access<P>,
    { workspace, instance, path }: FileAt,
    run: (at: ContentsAt) => Promise<ContentsAnswer<T>>,
  ): Promise<FilesAnswer<T>> {
    const verified = await instances.verify(access, { workspace, instance })
    if (verified.kind !== 'attachable') return verified
    const { directory: root, rootIdentity } = verified
    const place = relativePath(path)
    if (place === null) return refused('bad-path')
    // Without it the directory opened could be another one than the one verified.
    if (rootIdentity === undefined) return unavailable('root-identity')
    try {
      const answer = await run({ root, rootIdentity, path: place })
      return answer.kind === 'replaced' ? INSTANCE_REPLACED : answer
    } catch {
      return unavailable('contents')
    }
  }

  return {
    async list(access, at, asked = {}) {
      return reach(access, at, async place => {
        const limit = withinPage(asked.limit, FILE_PAGES.entries)
        return limit === null ? refused('bad-request') : contents.list(place, { ...asked, limit })
      })
    },

    look: (access, at) => reach(access, at, place => contents.look(place)),

    async read(access, at, range = {}) {
      return reach(access, at, async place => {
        const { from = 0 } = range
        const bytes = withinPage(range.bytes, FILE_PAGES.partBytes)
        return bytes === null || !isOffset(from)
          ? refused('bad-request')
          : contents.read(place, { from, bytes })
      })
    },

    async find(access, at, asked) {
      return reach(access, at, async place => {
        const limit = withinPage(asked.limit, FILE_PAGES.hits)
        return limit === null ? refused('bad-request') : contents.find(place, { ...asked, limit })
      })
    },
  }
}
