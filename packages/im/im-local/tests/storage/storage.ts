import { DatabaseSync } from 'node:sqlite'
import type { ImSqlOptions } from '../../src/index.ts'
import migration from '../../src/storage/migration.ts'
import participant from '../../src/storage/participant.ts'
import reader from '../../src/storage/read.ts'
import { portOf } from './in-process.ts'

/** The storage as the member is given it, on one database in this process, with every use of it counted. */
export function countedStorage() {
  const db = new DatabaseSync(':memory:')
  migration.up(portOf(db))
  const counts = { commits: 0, reads: 0 }
  const state = { away: false }
  const storage = {
    commit({ commands }: { commands: readonly { facts: never }[] }) {
      counts.commits += 1
      if (state.away) return Promise.reject(new Error('away'))
      db.exec('BEGIN')
      const replies = commands.map(({ facts }) => participant.execute(facts, portOf(db)))
      db.exec('COMMIT')
      const responses = replies.map(reply => ({
        participant: participant.participant,
        reply,
      }))
      return Promise.resolve({ kind: 'committed', responses })
    },
    read({ input, requestKey }: { input: never; requestKey: string }) {
      counts.reads += 1
      if (state.away) return Promise.resolve({ kind: 'unavailable' })
      const read = reader.read(input, portOf(db))
      return Promise.resolve(
        read.kind === 'read' ? { kind: 'read', requestKey, output: read.output } : read,
      )
    },
  }
  const bind = () =>
    Promise.resolve({ transactionDomain: 'd', combinationVersion: 'c', manifestDigest: 'm' })
  return { counts, state, sql: { storage: storage as never, bind } satisfies ImSqlOptions }
}
