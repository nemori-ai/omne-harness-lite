import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import type { Access, TenantId } from '@omne-harness/legal-identity'
import {
  relativePath,
  type FileAt,
  type FileLook,
  type FileMark,
  type FilesAnswer,
  type FilesPosition,
  type FilesSkipped,
  type InstanceAt,
  type WorkspaceFiles,
} from '@omne-harness/workspace-contract'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import {
  invalid,
  NO_PATH,
  notReached,
  prepareInstance,
  UNAVAILABLE,
  type Login,
  type WorkspaceContributionInput,
} from './prepare.ts'

type Handlers = Pick<
  AccessContribution<WorkspaceProtocol>['operations'],
  'list-files' | 'look-at-file' | 'seek-file' | 'read-file' | 'find-files' | 'read-overwritten'
>
type InstanceBody = Readonly<{ tenant: TenantId; workspace: string; instance: string }>
type FileBody = InstanceBody & Readonly<{ path: string }>

function answerOf<T, B>(answer: FilesAnswer<T>, body: (value: T) => B) {
  switch (answer.kind) {
    case 'read':
      return { outcome: 'succeeded', body: body(answer.value) } as const
    case 'absent':
      return NO_PATH
    case 'refused':
      return invalid(answer.reason)
    default:
      return notReached(answer)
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

const rangeOf = ({ from, limit }: Readonly<{ from?: number; limit?: number }>) => ({
  ...(from !== undefined && { from }),
  ...(limit !== undefined && { bytes: limit }),
})

export function createFileHandlers(input: WorkspaceContributionInput): Handlers {
  const onInstance =
    <B extends InstanceBody, T, R>(
      run: (
        files: WorkspaceFiles<unknown>,
        caller: Access<unknown>,
        at: InstanceAt,
        body: B,
      ) => Promise<FilesAnswer<T>>,
      answered: (value: T) => R,
    ) =>
    async (call: { principal: Login }, body: B) => {
      const ready = await prepareInstance(input, call.principal, body)
      if (ready.outcome !== null) return ready
      try {
        return answerOf(await run(ready.files, ready.caller, ready.at, body), answered)
      } catch {
        return UNAVAILABLE
      }
    }
  const onFile = <B extends FileBody, T, R>(
    run: (
      files: WorkspaceFiles<unknown>,
      caller: Access<unknown>,
      at: FileAt,
      body: B,
    ) => Promise<FilesAnswer<T>>,
    answered: (value: T) => R,
  ) =>
    onInstance(
      (files, caller, at, body: B) => run(files, caller, { ...at, path: body.path }, body),
      answered,
    )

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
    'look-at-file': onFile(
      (files, caller, at) => files.look(caller, at),
      ({ saving, version: _version, ...look }) =>
        look.kind === 'link' ? look : { ...lookOf(look), ...(saving !== null && { saving }) },
    ),
    'seek-file': onFile(
      (files, caller, at, { mark }: Parameters<Handlers['seek-file']>[1]) =>
        files.seek(caller, at, mark as FileMark),
      sought => sought,
    ),
    'read-file': onFile(
      (files, caller, at, body: Parameters<Handlers['read-file']>[1]) =>
        files.read(caller, at, rangeOf(body)),
      part => part,
    ),
    'read-overwritten': onInstance(
      (files, caller, at, body: Parameters<Handlers['read-overwritten']>[1]) =>
        files.readOverwritten(caller, at, body.overwritten, rangeOf(body)),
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
