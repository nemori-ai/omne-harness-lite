import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import { workspaceCodec, type Access, type TenantId } from '@omne-harness/legal-identity'
import {
  relativePath,
  type FileAt,
  type FileLook,
  type FilesAnswer,
  type FilesPosition,
  type FilesSkipped,
  type InstanceId,
  type WorkspaceFiles,
} from '@omne-harness/workspace-contract'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import {
  DENIED,
  prepare,
  UNAVAILABLE,
  type Login,
  type WorkspaceContributionInput,
} from './prepare.ts'

type Handlers = Pick<
  AccessContribution<WorkspaceProtocol>['operations'],
  'list-files' | 'look-at-file' | 'read-file' | 'find-files'
>
type FileBody = Readonly<{ tenant: TenantId; workspace: string; instance: string; path: string }>

const invalid = (reason: string) => ({ outcome: 'invalid', body: { reason } }) as const

function answerOf<T, B>(answer: FilesAnswer<T>, body: (value: T) => B) {
  switch (answer.kind) {
    case 'read':
      return { outcome: 'succeeded', body: body(answer.value) } as const
    case 'absent':
      return { outcome: 'not-found', body: { what: 'path' } } as const
    case 'instance-unavailable':
      return { outcome: 'not-found', body: { what: 'instance', reason: answer.reason } } as const
    case 'refused':
      return invalid(answer.reason)
    case 'not-permitted':
      return DENIED
    case 'unavailable':
      return UNAVAILABLE
  }
}

/** The protocol counts milliseconds from 1970, before which a file system may still put a file. */
function lookOf<L extends FileLook>(look: L): L {
  return look.kind === 'link' ? look : { ...look, modifiedMs: Math.max(0, look.modifiedMs) }
}

const skippedOf = (skipped: readonly FilesSkipped[]) =>
  skipped.map(({ why, count, first }) => ({ why, count, first: [...first] }))

/** Undefined when none was given, null when it names no place. */
function positionOf(
  after: Readonly<{ path: string; line?: number }> | undefined,
): FilesPosition | null | undefined {
  if (after === undefined) return undefined
  const path = relativePath(after.path)
  return path === null ? null : { ...after, path }
}

export function createFileHandlers(input: WorkspaceContributionInput): Handlers {
  const onFile =
    <B extends FileBody, T, R>(
      run: (
        files: WorkspaceFiles<unknown>,
        caller: Access<unknown>,
        at: FileAt,
        body: B,
      ) => Promise<FilesAnswer<T>>,
      answered: (value: T) => R,
    ) =>
    async (call: { principal: Login }, body: B) => {
      const ready = await prepare(input, call.principal, body.tenant)
      if (ready.outcome !== null) return ready
      const workspace = workspaceCodec.parse(body.workspace)
      if (!workspace.ok) return DENIED
      const { instance, path } = body
      const at = { workspace: workspace.value, instance: instance as InstanceId, path }
      try {
        return answerOf(await run(ready.faces.files, ready.caller, at, body), answered)
      } catch {
        return UNAVAILABLE
      }
    }

  return {
    'list-files': onFile(
      (files, caller, at, { after, limit }: Parameters<Handlers['list-files']>[1]) =>
        files.list(caller, at, {
          ...(after !== undefined && { after }),
          ...(limit !== undefined && { limit }),
        }),
      ({ entries, skipped, next }) => ({
        entries: entries.map(lookOf),
        skipped: skippedOf(skipped),
        next,
      }),
    ),
    'look-at-file': onFile((files, caller, at) => files.look(caller, at), lookOf),
    'read-file': onFile(
      (files, caller, at, { from, limit }: Parameters<Handlers['read-file']>[1]) =>
        files.read(caller, at, {
          ...(from !== undefined && { from }),
          ...(limit !== undefined && { bytes: limit }),
        }),
      part => part,
    ),
    'find-files': onFile(
      async (files, caller, at, body: Parameters<Handlers['find-files']>[1]) => {
        const { pattern, ignoreCase, everything, limit } = body
        const after = positionOf(body.after)
        if (after === null) return { kind: 'refused', reason: 'bad-request' } as const
        return files.find(caller, at, {
          pattern,
          ...(ignoreCase !== undefined && { ignoreCase }),
          ...(everything !== undefined && { everything }),
          ...(after !== undefined && { after }),
          ...(limit !== undefined && { limit }),
        })
      },
      ({ hits, skipped, end }) => ({ hits: [...hits], skipped: skippedOf(skipped), end }),
    ),
  }
}
