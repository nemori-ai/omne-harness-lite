import { SqliteStorageServicePlugin } from '@omne-harness/sqlite-provider/cordis'
import { storageHostKey, storageKey } from '@omne-harness/sql-contract/cordis'
import { defineRow } from '../../row.ts'

/** The storage row of a worker process: the operations and the sync of the storage service, over its local socket. */
export const serviceStorageRow = defineRow({
  row: 'storage',
  implementation: 'real',
  swap: { way: 'restart', why: 'the connection to the storage service' },
  manifest: { provides: [storageKey], injects: [storageHostKey], sameProviderGroup: null },
  lifecycle: { kind: 'entry-object', phase: 'storage', via: storageHostKey },
  plugin: SqliteStorageServicePlugin,
})
