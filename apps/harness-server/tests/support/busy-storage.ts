import { definePlugin } from '@omne-harness/kernel-basis/cordis'
import type { CommitRequestV2, SqlStorage } from '@omne-harness/sql-contract'
import { storageHostKey, storageKey } from '@omne-harness/sql-contract/cordis'
import {
  refusedCommit,
  unavailableRead,
  unknownCommit,
  type SqlStorageFault,
} from '@omne-harness/sql-contract/testing'
import { SqliteStoragePlugin } from '@omne-harness/sqlite-provider/cordis'
import { defineRow } from '../../src/row.ts'

export const LOST_COMMITS = 'nobody knows what became of its commits'

/** The ways a storage is busy for a while: full, too slow to read, or not able to say what became of a commit. */
export const BUSY: readonly (readonly [string, SqlStorageFault])[] = [
  ['its writes are full', { commit: request => refusedCommit(request, 'queue_full') }],
  ['its reads are full', { read: request => unavailableRead(request, 'queue_full') }],
  ['its reads wait too long', { read: request => unavailableRead(request, 'queue_timeout') }],
  [LOST_COMMITS, { commit: request => unknownCommit(request, 'reply_wait_expired') }],
]

/** The storage row of the release with a fault that the test starts and ends: what is asked meanwhile is counted by its name. */
export function busyStorage() {
  let fault: SqlStorageFault = {}
  let armed: Readonly<{
    at: (request: CommitRequestV2) => boolean
    fault: SqlStorageFault
  }> | null = null
  const asked = new Map<string, number>()
  const count = (name: string) => void asked.set(name, (asked.get(name) ?? 0) + 1)
  const begin = (next: SqlStorageFault) => {
    armed = null
    fault = next
  }
  const plugin = definePlugin({
    name: 'busy-sqlite-storage',
    Config: SqliteStoragePlugin.Config,
    inject: [storageHostKey],
    async apply(ctx, config) {
      await SqliteStoragePlugin.apply(ctx, config)
      const storage = ctx.get(storageKey, false) as SqlStorage
      const { commit, read } = storage
      const busyCommit: SqlStorage['commit'] = async (request, options) => {
        const next = () => commit(request, options)
        if (armed?.at(request) === true) begin(armed.fault)
        if (fault.commit === undefined) return next()
        count(request.identity.operation)
        return fault.commit(request, next)
      }
      const busyRead: SqlStorage['read'] = async (request, options) => {
        const next = () => read(request, options)
        if (fault.read === undefined) return next()
        count(request.handler)
        return fault.read(request, next)
      }
      Object.defineProperty(storage, 'commit', { value: busyCommit })
      Object.defineProperty(storage, 'read', { value: busyRead })
    },
  })
  const row = defineRow({
    row: 'storage',
    implementation: 'real',
    manifest: { provides: [storageKey], injects: [storageHostKey], sameProviderGroup: null },
    lifecycle: { kind: 'entry-object', phase: 'storage', via: storageHostKey },
    plugin,
  })
  return {
    plugins: () => ({ storageRow: row }),
    /** How often each operation or read was asked for in the fault that lasts now. */
    asked: asked as ReadonlyMap<string, number>,
    starts: begin,
    /** The fault starts by itself with the first commit that is this one. */
    startsAt(at: (request: CommitRequestV2) => boolean, next: SqlStorageFault) {
      armed = { at, fault: next }
    },
    ends() {
      asked.clear()
      armed = null
      fault = {}
    },
  }
}
