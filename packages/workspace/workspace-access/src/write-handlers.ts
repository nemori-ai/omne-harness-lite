import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  ContentVersion,
  FilesMerged,
  FileWrite,
  GivenContent,
  PartsWanted,
  Seen,
  WriteAnswer,
  WriteEnd,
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
  'write-file' | 'query-write-file' | 'send-file-part' | 'merge-files'
>
type Body<K extends keyof Handlers> = Parameters<Handlers[K]>[1]
type WriteBody = Body<'write-file'>['write']
type GivenBody = Body<'merge-files'>['base']

/** The one person a tenant is; another tenant is only told that it was another participant. */
const PERSON = '你'
/** More of them than a client reads in one answer. */
const CHANGES_MOST = 20_000
const UNKNOWN = Object.freeze({ outcome: 'unknown' as const })
const BUSY = { outcome: 'limited', body: {} } as const

const VERSION = /^sha256:[0-9a-f]{64}$/u
const versionOf = (text: string): ContentVersion | null =>
  VERSION.test(text) ? (text as ContentVersion) : null

function givenOf(body: GivenBody): GivenContent | null {
  if (body.kind === 'whole') return body
  const version = versionOf(body.version)
  return version === null ? null : { ...body, version }
}

function seenOf(body: Extract<WriteBody, { kind: 'move' | 'remove' }>['seen']): Seen | null {
  if (body.kind === 'directory') return body
  const version = versionOf(body.version)
  return version === null ? null : { ...body, version }
}

/** The write as the domain takes it; null when it carries a text that is no version. */
function writeOf(body: WriteBody): FileWrite | null {
  switch (body.kind) {
    case 'put': {
      const content = givenOf(body.content)
      const over = body.over === null ? 'absent' : versionOf(body.over)
      return content === null || over === null ? null : { kind: 'put', content, over }
    }
    case 'make-directory':
      return body
    case 'move': {
      const seen = seenOf(body.seen)
      return seen === null ? null : { ...body, seen }
    }
    case 'remove': {
      const seen = seenOf(body.seen)
      return seen === null ? null : { ...body, seen }
    }
  }
}

const notCommitted = <T>(body: T) => ({ outcome: 'not-committed', body }) as const
const wanted = (answer: PartsWanted) =>
  notCommitted(
    answer.kind === 'parts-missing'
      ? { why: answer.kind, of: answer.of, missing: [...answer.missing] }
      : { why: answer.kind, of: answer.of },
  )

function answerOf(answer: WriteAnswer) {
  switch (answer.kind) {
    case 'written':
      return {
        outcome: 'succeeded',
        body: {
          version: answer.version,
          overwritten: answer.overwritten,
          leftover: answer.leftover,
        },
      } as const
    case 'conflict':
      return { outcome: 'conflict', body: { path: answer.path, present: answer.present } } as const
    case 'full':
      return { outcome: 'limited', body: { what: answer.what } } as const
    case 'refused':
      return invalid(answer.reason)
    case 'absent':
      return NO_PATH
    case 'unknown':
      return UNKNOWN
    case 'asked-before':
      return notCommitted({ why: answer.kind })
    case 'forgotten':
      return notCommitted({ why: answer.kind, afterMs: answer.afterMs })
    case 'ahead':
      return notCommitted({ why: answer.kind, nowMs: answer.nowMs })
    case 'parts-missing':
    case 'parts-unseen':
      return wanted(answer)
    default:
      return notReached(answer)
  }
}

/** What it answered then. That the instance could not be reached then is not told apart from another basis. */
function endOf(end: WriteEnd) {
  switch (end.kind) {
    case 'unavailable':
    case 'not-permitted':
      return { kind: 'unavailable' } as const
    default:
      return end
  }
}

function mergedOf(merged: Exclude<FilesMerged, { kind: 'unsupported' }>) {
  switch (merged.kind) {
    case 'merged':
      return { ...merged, changes: [...merged.changes] }
    case 'overlapping':
      return { ...merged, overlaps: [...merged.overlaps], changes: [...merged.changes] }
    case 'not-lines':
      return merged
  }
}

type InstanceBody = Readonly<{ tenant: TenantId; workspace: string; instance: string }>

export function createWriteHandlers(input: WorkspaceContributionInput): Handlers {
  const onInstance =
    <B extends InstanceBody, R, F>(
      run: (
        ready: Extract<Awaited<ReturnType<typeof prepareInstance>>, { outcome: null }>,
        body: B,
      ) => Promise<R>,
      failed: F,
    ) =>
    async (call: { principal: Login }, body: B) => {
      const ready = await prepareInstance(input, call.principal, body)
      if (ready.outcome !== null) return ready
      try {
        return await run(ready, body)
      } catch {
        return failed
      }
    }

  return {
    'write-file': onInstance(async ({ files, caller, at }, body: Body<'write-file'>) => {
      const write = writeOf(body.write)
      if (write === null) return invalid('bad-request')
      const { path, operation } = body
      return answerOf(await files.write(caller, { ...at, path }, operation, write, PERSON))
    }, UNKNOWN),

    'query-write-file': onInstance(
      async ({ files, caller, at }, { operation }: Body<'query-write-file'>) => {
        const fate = await files.fate(caller, at, operation)
        switch (fate.kind) {
          case 'ended':
            return {
              outcome: 'succeeded',
              body: { kind: fate.kind, end: endOf(fate.end) },
            } as const
          case 'never-seen':
          case 'forgotten':
            return { outcome: 'succeeded', body: fate } as const
          case 'refused':
            return invalid(fate.reason)
          default:
            return notReached(fate)
        }
      },
      UNAVAILABLE,
    ),

    'send-file-part': onInstance(async ({ files, caller, at }, body: Body<'send-file-part'>) => {
      const { operation, of, index, bytes } = body
      const version = versionOf(body.version)
      if (version === null) return invalid('bad-request')
      const answer = await files.sendPart(caller, at, operation, { of, index, version, bytes })
      switch (answer.kind) {
        case 'held':
          return { outcome: 'succeeded', body: {} } as const
        case 'other-bytes':
        case 'too-late':
          return { outcome: 'conflict', body: { why: answer.kind } } as const
        case 'busy':
          return BUSY
        case 'refused':
          return invalid(answer.reason)
        default:
          return notReached(answer)
      }
    }, UNKNOWN),

    'merge-files': onInstance(async ({ files, caller, at }, body: Body<'merge-files'>) => {
      const [base, left, right] = [givenOf(body.base), givenOf(body.left), givenOf(body.right)]
      if (base === null || left === null || right === null) return invalid('bad-request')
      const merged = await files.merge(caller, at, body.operation, { base, left, right })
      switch (merged.kind) {
        case 'merged':
        case 'overlapping':
        case 'not-lines':
          return 'changes' in merged && merged.changes.length > CHANGES_MOST
            ? ({ outcome: 'unsupported', body: { reason: 'too-many-changes' } } as const)
            : ({ outcome: 'succeeded', body: mergedOf(merged) } as const)
        case 'unsupported':
          return { outcome: 'unsupported', body: { reason: merged.reason } } as const
        case 'parts-missing':
        case 'parts-unseen':
          return wanted(merged)
        case 'refused':
          return invalid(merged.reason)
        default:
          return notReached(merged)
      }
    }, UNAVAILABLE),
  }
}
