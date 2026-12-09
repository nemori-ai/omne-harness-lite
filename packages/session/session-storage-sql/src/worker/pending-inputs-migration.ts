import { runStartBar, type WorkSnapshot } from '@omne-harness/session-contract'
import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { oneRow, rowsOf, text, type Executor } from './support.ts'
import { readMember } from './state-rows.ts'

export const PENDING_INPUTS_MIGRATION = Object.freeze({
  owner: 'session',
  id: '017-pending-inputs-can-start',
})

type Barred = Parameters<typeof runStartBar>[0]

/** The sessions indexed for inputs although nothing lets a Run start: the index said work where the judgment says none. */
function barred(port: Executor): Readonly<{ tenant: string; session: string }>[] {
  const indexed = rowsOf(
    port,
    "SELECT tenant, session FROM sl_pending_idx WHERE reason = 'inputs' ORDER BY tenant, session",
    [],
  )
  return indexed.flatMap(row => {
    const tenant = text(row['tenant'])
    const session = text(row['session'])
    const state = oneRow(
      port,
      'SELECT snapshot FROM sl_state WHERE tenant = ? AND session = ? LIMIT 1',
      [tenant, session],
    )
    if (state === undefined || state['snapshot'] === null) return []
    const head = text(state['snapshot'])
    const member = (name: keyof WorkSnapshot) => readMember(port, tenant, session, head, name)
    const view = {
      lifecycle: member('lifecycle'),
      frozen: member('frozen') ?? null,
      run: member('run'),
      awaitingPerson: member('awaitingPerson'),
    } as unknown as Barred
    return runStartBar(view) === null ? [] : [{ tenant, session }]
  })
}

const migration: MigrationModule = {
  ...PENDING_INPUTS_MIGRATION,
  up(port) {
    for (const { tenant, session } of barred(port))
      port.execute(
        "DELETE FROM sl_pending_idx WHERE tenant = ? AND reason = 'inputs' AND session = ?",
        [tenant, session],
      )
  },
  verify(port) {
    return barred(port).length === 0
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'a session that cannot start a Run is indexed for inputs' }
  },
}
export default migration
