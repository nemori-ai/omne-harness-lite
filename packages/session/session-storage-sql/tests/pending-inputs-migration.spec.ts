import { describe, expect, it } from 'vitest'
import { sessionStorageMaterials } from '../src/materials.ts'
import migration from '../src/worker/pending-inputs-migration.ts'
import { FIXTURE_READ_OUTPUT_LIMIT_BYTES } from './fixtures/read-limit.ts'
import { migratedPort } from './fixtures/sqlite-storage.ts'

const TERMINAL = { kind: 'terminal' }
const HEADS: Readonly<Record<string, object | null>> = {
  'waits-for-a-person': { lifecycle: 'dormant', frozen: null, run: TERMINAL, awaitingPerson: true },
  archived: { lifecycle: 'archived', frozen: null, run: TERMINAL },
  frozen: { lifecycle: 'active', frozen: { reason: 'x' }, run: TERMINAL },
  running: { lifecycle: 'active', frozen: null, run: { kind: 'active' } },
  'can-start': { lifecycle: 'dormant', frozen: null, run: TERMINAL },
  'no-state': null,
}

function seeded() {
  const { port } = migratedPort()
  for (const [session, head] of Object.entries(HEADS)) {
    port.execute("INSERT INTO sl_pending_idx (tenant, reason, session) VALUES ('t', 'inputs', ?)", [
      session,
    ])
    port.execute(
      "INSERT INTO sl_pending_idx (tenant, reason, session) VALUES ('t', 'controls', ?)",
      [session],
    )
    if (head !== null)
      port.execute(
        "INSERT INTO sl_state (tenant, session, snapshot, covered) VALUES ('t', ?, ?, 1)",
        [session, JSON.stringify(head)],
      )
  }
  const indexed = (reason: string) =>
    port
      .execute('SELECT session FROM sl_pending_idx WHERE reason = ? ORDER BY session', [reason])
      .rows.map(row => String(row[0]))
  return { port, indexed }
}

describe('the migration session/017-pending-inputs-can-start', () => {
  it('takes out of the inputs index the sessions no Run can start in, and touches no other reason', () => {
    const { port, indexed } = seeded()
    expect(migration.verify(port as never).kind).toBe('failed')
    migration.up(port as never)
    expect(indexed('inputs')).toEqual(['can-start', 'no-state'])
    expect(indexed('controls')).toEqual(Object.keys(HEADS).sort())
    expect(migration.verify(port as never)).toEqual({ kind: 'verified' })
  })

  it('is registered after the state items it reads', () => {
    const materials = sessionStorageMaterials({
      readOutputLimitBytes: FIXTURE_READ_OUTPUT_LIMIT_BYTES,
    })
    const found = materials.migrations.find(item => item.id === '017-pending-inputs-can-start')
    expect(found?.owner).toBe('session')
    expect(found?.requires.map(ref => ref.id)).toEqual(['004-state-items'])
  })
})
