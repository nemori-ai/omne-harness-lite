import type { Context } from '@deepseek-ai/cordis'
import { decodeAgentExecutionId } from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionId, TouchedFile, WorkSnapshot } from '@omne-harness/session-contract'
import type { SeenFilesSource } from '@omne-harness/tool-host-local'
import { sessionWorkReaderOf, type ToolRequestPorts } from '../../entry/tool-requests.ts'
import { catchUpSessionToolLog } from '../session-ad06/index.ts'
import type { ToolRuntimeConfig } from './config.ts'
import { sessionWorkOf } from './session-work.ts'

type Asked = Parameters<SeenFilesSource<unknown>['lastSeen']>[0]
type Place = Readonly<{ tenant: TenantId; session: SessionId }>

export type SessionSeenFilesPorts = Readonly<{
  readWork: ToolRequestPorts['readWork']
  /** Puts into the state of the session what its calls have ended with and it has not taken yet. */
  catchUp(at: Place, work: WorkSnapshot): Promise<void>
}>

type Digest = Awaited<ReturnType<SeenFilesSource<unknown>['lastSeen']>>
const isDigest = (version: string | null): version is NonNullable<Digest> =>
  version?.startsWith('sha256:') ?? false

function lastIn(files: readonly TouchedFile[], { workspace, instance, path }: Asked): Digest {
  const file = files.find(
    each =>
      each.kind === 'seen' &&
      each.path === path &&
      each.instance === instance &&
      each.workspace === workspace,
  )
  return file?.kind === 'seen' && isDigest(file.version) ? file.version : null
}

/** What the session a call works for last read or wrote of a file, from its state. A call that is no session's has no record. */
export function seenBySession({
  readWork,
  catchUp,
}: SessionSeenFilesPorts): SeenFilesSource<unknown>['lastSeen'] {
  return async asked => {
    const { principal, tenant, now } = asked
    const session = sessionWorkOf(principal, tenant)?.session as SessionId | undefined
    if (session === undefined) return null
    const access = { principal, tenant, session }
    const work = await readWork(access)
    if (work === undefined || 'failure' in work) return null
    const last = lastIn(work.ok.touchedFiles ?? [], asked)
    if (last === now) return last
    await catchUp({ tenant, session }, work.ok)
    const again = await readWork(access)
    return again === undefined || 'failure' in again
      ? last
      : lastIn(again.ok.touchedFiles ?? [], asked)
  }
}

export function seenFilesOf(
  root: Context,
  bounds: ToolRuntimeConfig['seenFiles'],
): SeenFilesSource<unknown> {
  return {
    ...bounds,
    lastSeen: seenBySession({
      readWork: sessionWorkReaderOf(root),
      async catchUp({ tenant, session }, { run }) {
        if (run.kind !== 'active') return
        const execution = decodeAgentExecutionId(run.execution.execution)
        if ('failure' in execution) return
        await catchUpSessionToolLog(root, { tenant, session, execution: execution.ok })
      },
    }),
  }
}
