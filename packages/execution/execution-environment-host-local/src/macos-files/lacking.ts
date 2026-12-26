import { realpath } from 'node:fs/promises'
import { scopeRoots, type FacilityResult } from '@omne-harness/execution-environment-contract'
import type { FilesInput, OwnedFiles } from '../files-backend.ts'
import type { HostFileDiagnostic } from '../host-file-batch.ts'
import { hearingStrays } from '../strays.ts'
import { filesHelper } from './helper-program.ts'
import { probeMacosFilesPrerequisite } from './prerequisite.ts'

type Lacking = Extract<HostFileDiagnostic, { kind: 'filesUnavailable' }>['source']
type Asked = Readonly<{ requestId: string }>

async function lackingFor({ scope, stateDirectory }: FilesInput): Promise<Lacking | undefined> {
  if ((await filesHelper()).kind !== 'ready') return 'helper'
  for (const root of [...(scopeRoots(scope, 'read') ?? []), ...(scopeRoots(scope, 'write') ?? [])])
    if ((await realpath(root).catch(() => undefined)) === undefined) return 'root'
  const probed = await probeMacosFilesPrerequisite(stateDirectory)
  return probed === 'satisfied' ? undefined : 'prerequisite'
}

/** Tells the diagnostics what the host lacks when that is why a request is refused as unavailable, and what a request
 *  made in another directory than its own. */
export function tellingLacks(files: OwnedFiles, input: FilesInput): OwnedFiles {
  const { diagnose } = input
  if (diagnose === undefined) return files
  const telling =
    <Q extends Asked, A extends Pick<FacilityResult<unknown>, 'kind'>>(
      operation: string,
      perform: (request: Q) => Promise<A>,
    ) =>
    async (request: Q): Promise<A> => {
      const { requestId } = request
      const tell = (diagnostic: HostFileDiagnostic) => {
        try {
          diagnose(diagnostic)
        } catch {}
      }
      const answer = await hearingStrays(
        path => tell({ kind: 'madeElsewhere', path, requestId }),
        () => perform(request),
      )
      if (answer.kind !== 'rejected' || Reflect.get(answer, 'reason') !== 'unavailable')
        return answer
      const source = await lackingFor(input).catch(() => undefined)
      if (source !== undefined) tell({ kind: 'filesUnavailable', source, operation, requestId })
      return answer
    }
  return {
    ...files,
    read: telling('read', files.read),
    stat: telling('stat', files.stat),
    write: telling('write', files.write),
    list: telling('list', files.list),
    search: telling('search', files.search),
    mkdir: telling('mkdir', files.mkdir),
    remove: telling('remove', files.remove),
    move: telling('move', files.move),
    copy: telling('copy', files.copy),
    commitBatch: telling('commitBatch', files.commitBatch),
  }
}
