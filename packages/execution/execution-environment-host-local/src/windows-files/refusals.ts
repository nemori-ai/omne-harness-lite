import type { FileSystemFacility } from '@omne-harness/execution-environment-contract'
import type { VersionedCommit, VersionedEntry } from '../host-file-batch.ts'
import { reject } from '../host-paths.ts'

type Files = FileSystemFacility<unknown>
type CommitBatch = Files['commitBatch']

const isVersioned = (
  entry: Parameters<CommitBatch>[0]['entries'][number],
): entry is VersionedEntry => 'expectedVersion' in entry

/** The same for a batch: it goes on where every entry is on the condition of a version. */
export const onVersionsOnly =
  (commit: (request: VersionedCommit) => ReturnType<CommitBatch>): CommitBatch =>
  async request => {
    const entries = request.entries.filter(isVersioned)
    return entries.length === request.entries.length
      ? commit({ ...request, entries })
      : reject(request.requestId, 'unsupported')
  }

/** On a platform whose steps have not been tried, a change on the condition of the content is refused by name:
 *  the time and size of a file never stand in for it. */
export function withoutContentChecks<F extends Pick<Files, 'write' | 'remove' | 'stat'>>(
  files: F,
): F & Pick<Files, 'listKept' | 'readKept'> {
  const { write, remove, stat } = files
  return {
    ...files,
    write: async request =>
      request.expected === undefined && request.executable === undefined
        ? write(request)
        : reject(request.requestId, 'unsupported'),
    remove: async request =>
      request.expected === undefined ? remove(request) : reject(request.requestId, 'unsupported'),
    async stat(request) {
      const answer = await stat(request)
      if (!request.contentChecked || answer.kind !== 'done') return answer
      const contentChecked = { kind: 'absent', why: 'platform' } as const
      return { ...answer, value: { ...answer.value, contentChecked } }
    },
    listKept: async request => reject(request.requestId, 'unsupported'),
    readKept: async request => reject(request.requestId, 'unsupported'),
  }
}
