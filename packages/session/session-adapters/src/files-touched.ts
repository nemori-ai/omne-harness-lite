import { createHash } from 'node:crypto'
import type { TenantId } from '@omne-harness/legal-identity'
import {
  deriveSessionOperation,
  type FileTouch,
  type SessionFailure,
  type SessionFileTouches,
  type SessionId,
  type SessionReconciliation,
} from '@omne-harness/session-contract'
import type {
  ToolFileTouch,
  ToolFileTouches,
  ToolInvocationRef,
  ToolResultVersion,
} from '@omne-harness/tool-contract'
import { canonical } from './testing/canonical.ts'

function fileTouch(touch: ToolFileTouch): FileTouch {
  const { atMs, path } = touch
  switch (touch.kind) {
    case 'read':
      return { kind: 'seen', atMs, path, version: touch.version, stamp: touch.stamp }
    case 'written': {
      // A version stands for all that is in it: of one it has not seen whole the session knows none.
      const version = touch.isPartlySeen === true ? null : touch.version
      return { kind: 'seen', atMs, path, version, stamp: touch.stamp }
    }
    case 'moved': {
      const { from, isDirectory, stamp } = touch
      return { kind: 'moved', atMs, from, path, isDirectory, version: null, stamp }
    }
    case 'removed':
      return { kind: 'gone', atMs, path, isDirectory: touch.isDirectory }
  }
}

export const sessionFileTouches = ({ instances }: ToolFileTouches): readonly SessionFileTouches[] =>
  instances.map(({ workspace, instance, files }) => ({
    workspace,
    instance,
    files: files.map(fileTouch),
  }))

const PASSING: ReadonlySet<SessionFailure['kind']> = new Set([
  'unavailable',
  'commit-unknown',
  'changed',
  'quarantined',
])

export type FilesTouchedInput<P> = Readonly<{
  sessionOf(principal: P, tenant: TenantId): SessionId | undefined
  receive(): SessionReconciliation<P>['receive'] | undefined
  warn(line: string): void
}>

/** Answers whether it is settled: recorded, or with no session left that would take it. */
export function createFilesTouched<P>({ sessionOf, receive, warn }: FilesTouchedInput<P>) {
  return async (
    given: Readonly<{
      principal: P
      tenant: TenantId
      reference: ToolInvocationRef
      result: ToolResultVersion
      touches: ToolFileTouches
    }>,
  ): Promise<boolean> => {
    const { principal, tenant, reference, result, touches } = given
    const session = sessionOf(principal, tenant)
    if (session === undefined || touches.instances.length === 0) return true
    const take = receive()
    if (take === undefined) return false
    const fact = {
      kind: 'files-touched',
      producer: { kind: 'tool', call: reference },
      source: {
        owner: '@omne-harness/tool',
        record: result,
        revision: '1',
        digest: createHash('sha256').update(canonical(touches)).digest('hex'),
      },
      fileTouches: sessionFileTouches(touches),
    } as const
    const operation = deriveSessionOperation({ kind: 'fact', fact })
    const answer = await take({ principal, tenant, session, operation, fact })
    if ('ok' in answer) return true
    if (PASSING.has(answer.failure.kind)) return false
    warn(`session ${session} did not take what ${reference} did with files: ${answer.failure.kind}`)
    return true
  }
}
