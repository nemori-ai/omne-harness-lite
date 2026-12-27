import type { Access } from '@omne-harness/legal-identity'
import {
  FILE_PAGES,
  relativePath,
  type ContentsAnswer,
  type ContentsAt,
  type FileAt,
  type FileRange,
  type FileRefusal,
  type FilesAnswer,
  type InstanceAt,
  type WorkspaceContents,
  type WorkspaceFiles,
  type WorkspaceFileWrites,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import { unavailable } from './gate.ts'
import { INSTANCE_REPLACED, rootOf, type Root } from './instance-place.ts'

const refused = (why: FileRefusal) => ({ kind: 'refused', reason: why }) as const

/** Asking for more than one answer holds gives a full answer; only what is no number of things is refused. */
function withinPage(asked: number | undefined, most: number): number | null {
  if (asked === undefined) return most
  return Number.isSafeInteger(asked) && asked > 0 ? Math.min(asked, most) : null
}

function rangeOf({ from = 0, bytes, countsLines }: Partial<FileRange>): FileRange | null {
  const part = withinPage(bytes, FILE_PAGES.partBytes)
  return part === null || !Number.isSafeInteger(from) || from < 0
    ? null
    : { from, bytes: part, ...(countsLines && { countsLines }) }
}

export type FilesDependencies<P> = Readonly<{
  instances: Pick<WorkspaceInstances<P>, 'verify'>
  contents: WorkspaceContents
  /** Where the calls on one write meet. */
  writes: WorkspaceFileWrites<P>
}>

export function createFiles<P>(deps: FilesDependencies<P>): WorkspaceFiles<P> {
  const { instances, contents, writes } = deps

  async function below<T>(
    access: Access<P>,
    at: InstanceAt,
    run: (root: Root) => Promise<ContentsAnswer<T>>,
  ): Promise<FilesAnswer<T>> {
    const place = await rootOf(instances, access, at)
    if (place.kind !== 'root') return place
    try {
      const answer = await run(place.root)
      return answer.kind === 'replaced' ? INSTANCE_REPLACED : answer
    } catch {
      return unavailable('contents')
    }
  }

  const reach = <T>(
    access: Access<P>,
    at: FileAt,
    run: (at: ContentsAt) => Promise<ContentsAnswer<T>>,
  ): Promise<FilesAnswer<T>> =>
    below(access, at, async root => {
      const path = relativePath(at.path)
      return path === null ? refused('bad-path') : run({ ...root, path })
    })

  return {
    async list(access, at, asked = {}) {
      return reach(access, at, async place => {
        const limit = withinPage(asked.limit, FILE_PAGES.entries)
        return limit === null ? refused('bad-request') : contents.list(place, { ...asked, limit })
      })
    },

    look: (access, at) => reach(access, at, place => contents.look(place)),

    seek: (access, at, mark) => reach(access, at, place => contents.seek(place, mark)),

    async read(access, at, asked = {}, signal) {
      return reach(access, at, async place => {
        const range = rangeOf(asked)
        return range === null ? refused('bad-request') : contents.read(place, range, signal)
      })
    },

    async find(access, at, asked) {
      return reach(access, at, async place => {
        const limit = withinPage(asked.limit, FILE_PAGES.hits)
        return limit === null ? refused('bad-request') : contents.find(place, { ...asked, limit })
      })
    },

    async readOverwritten(access, at, id, asked = {}) {
      return below(access, at, async root => {
        const range = rangeOf(asked)
        return range === null ? refused('bad-request') : contents.readOverwritten(root, id, range)
      })
    },

    write: writes.write,
    fate: writes.fate,
    sendPart: writes.sendPart,
    merge: writes.merge,
  }
}
