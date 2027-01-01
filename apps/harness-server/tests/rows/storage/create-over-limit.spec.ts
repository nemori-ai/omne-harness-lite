// @module-tag slow
import { describe, expect, it } from 'vitest'
import type { CommitRequestV2, CommitResultV2, SqlStorage } from '@omne-harness/sql-contract'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'

/** Less than a create of the release and than the tools of its first request: as if an Agent held many more tools. */
const LIMIT = 300_000
/** What carries the tools of a session; the settings of a tenant grow with the release and are not what is asked here. */
const CARRIES_TOOLS: ReadonlySet<string> = new Set(['session', 'execution-record'])

/** Refuses each such command over `LIMIT` as the storage refuses one over its own limit. */
function limited(tree: ReleaseTree): string[] {
  const storage = tree.env.readTrusted(storageKey).get(storageKey) as SqlStorage | undefined
  if (storage === undefined) throw new Error('no storage service')
  const commit = storage.commit.bind(storage)
  const refused: string[] = []
  Object.assign(storage, {
    commit: (
      input: CommitRequestV2,
      options?: Parameters<SqlStorage['commit']>[1],
    ): Promise<CommitResultV2> => {
      const over = input.commands.find(
        command =>
          CARRIES_TOOLS.has(command.participant) &&
          Buffer.byteLength(JSON.stringify(command), 'utf8') > LIMIT,
      )
      if (over === undefined) return commit(input, options)
      refused.push(over.participant)
      return Promise.resolve({
        kind: 'rejected_before_accept',
        reason: 'command_limit',
        identity: input.identity,
        diagnostic: 'command_limit',
      } as CommitResultV2)
    },
  })
  return refused
}

describe('a session whose tools are more than one commit carries', () => {
  it(
    'is created, asks the model and answers as any other',
    { tags: ['slow'], timeout: 240_000 },
    async () => {
      await onReleaseTree(
        { script: toolCallsThenText(() => []), permission: 'bypass-permissions' },
        async tree => {
          const refused = limited(tree)
          const session = await tree.startSession('Say hello.')
          const entries = await pollUntil(
            'the first run',
            () => historyOf(tree, session),
            found => found.some(entry => entry.kind === 'run.terminal'),
          )
          expect(entries.map(entry => entry.kind)).toContain('message.assistant')
          expect([...new Set(refused)].sort()).toEqual(['execution-record', 'session'])
          const work = await tree.work(session)
          if (!('ok' in work)) throw new Error(JSON.stringify(work.failure))
          expect(work.ok.residents.length).toBeGreaterThan(20)
        },
      )
    },
  )
})
