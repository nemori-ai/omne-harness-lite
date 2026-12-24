import type { FileSystemFacility } from '@omne-harness/execution-environment-contract'
import { reject } from '../host-paths.ts'

/** On a platform whose steps have not been tried, a change on the condition of the content is refused by name:
 *  the time and size of a file never stand in for it. */
export function refuseContentChecks(files: FileSystemFacility<unknown>): void {
  const { write, remove, stat } = files
  files.write = async request =>
    request.expected === undefined && request.executable === undefined
      ? write(request)
      : reject(request.requestId, 'unsupported')
  files.remove = async request =>
    request.expected === undefined ? remove(request) : reject(request.requestId, 'unsupported')
  files.stat = async request => {
    const answer = await stat(request)
    if (!request.contentChecked || answer.kind !== 'done') return answer
    const contentChecked = { kind: 'absent', why: 'platform' } as const
    return { ...answer, value: { ...answer.value, contentChecked } }
  }
  files.readKept = async request => reject(request.requestId, 'unsupported')
}
