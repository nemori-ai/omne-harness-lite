import type { MigrationModule, MigrationPort } from '@omne-harness/sql-contract/worker'

export const BINDING_RELEASE_MIGRATION = Object.freeze({
  owner: 'model',
  id: '005-bindings-of-calls-at-rest',
})

const AT_REST = `EXISTS (SELECT 1 FROM md_call
  WHERE md_call.tenant = md_operation.tenant AND md_call.call = md_operation.call AND md_call.pending = 0)`

function verify(port: MigrationPort): ReturnType<MigrationModule['verify']> {
  const found = port.execute(`SELECT 1 FROM md_operation WHERE ${AT_REST} LIMIT 1`, [])
  return found.rows.length === 0
    ? { kind: 'verified' }
    : { kind: 'failed', diagnostic: 'calls with no work left still hold bindings' }
}

export const bindingReleaseMigration: MigrationModule = {
  owner: BINDING_RELEASE_MIGRATION.owner,
  id: BINDING_RELEASE_MIGRATION.id,
  up(port) {
    port.execute(`DELETE FROM md_operation WHERE ${AT_REST}`, [])
  },
  verify,
}
export default bindingReleaseMigration
