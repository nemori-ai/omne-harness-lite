import { SqliteStorageServicePlugin } from '@omne-harness/sqlite-provider/cordis'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import { defineRow } from '../../row.ts'

/** The storage row of a worker process: the service's four operations, over its local socket. */
export const serviceStorageRow = defineRow({
  row: 'storage',
  implementation: 'real',
  swap: { way: 'restart', why: 'the connection to the storage service' },
  manifest: { provides: [storageKey], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: SqliteStorageServicePlugin,
})
