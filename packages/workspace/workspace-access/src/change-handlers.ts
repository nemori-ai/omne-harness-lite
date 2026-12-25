import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import type { ChangedFile, RecordedChange } from '@omne-harness/workspace-contract'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import {
  notReached,
  prepareInstance,
  UNAVAILABLE,
  type WorkspaceContributionInput,
} from './prepare.ts'

type Handlers = Pick<AccessContribution<WorkspaceProtocol>['operations'], 'read-changes'>

/** An answer stays well within what a client reads at once, however many files one change is of. */
const PAGE_LENGTH = 500_000
const FILE_LENGTH = 200

const lengthOf = ({ files }: RecordedChange): number =>
  files.reduce((sum, file) => {
    const from = file.kind === 'moved' ? file.from.length : 0
    return sum + FILE_LENGTH + file.path.length + from
  }, 0)

/** As many of them as fit, and always the first. */
function fitting(changes: readonly RecordedChange[]): readonly RecordedChange[] {
  let length = 0
  const end = changes.findIndex((change, at) => {
    length += lengthOf(change)
    return at > 0 && length > PAGE_LENGTH
  })
  return end === -1 ? changes : changes.slice(0, end)
}

function fileOf(file: ChangedFile) {
  switch (file.kind) {
    case 'written':
      return { kind: file.kind, path: file.path, version: file.after }
    case 'moved':
      return { kind: file.kind, from: file.from, path: file.path }
    case 'removed':
      return { kind: file.kind, path: file.path }
  }
}

const nameOf = (by: RecordedChange['by']) =>
  by.kind === 'named' ? { kind: by.kind, name: by.name } : by

export function createChangeHandlers(input: WorkspaceContributionInput): Handlers {
  return {
    async 'read-changes'(call, body) {
      const ready = await prepareInstance(input, call.principal, body)
      if (ready.outcome !== null) return ready
      const read = await ready.record.since(ready.caller, ready.at, body.after).catch(() => null)
      if (read === null) return UNAVAILABLE
      if (read.kind !== 'read') return notReached(read)
      const changes = fitting(read.changes)
      const isCut = changes.length < read.changes.length
      return {
        outcome: 'succeeded',
        body: {
          changes: changes.map(({ position, by, files }) => ({
            position,
            by: nameOf(by),
            files: files.map(fileOf),
          })),
          position: isCut ? (changes.at(-1)?.position ?? body.after) : read.position,
          isAll: read.isAll && !isCut,
          isWhole: read.isWhole,
        },
      }
    },
  }
}
