import { commitWrite, type WriteCommand } from '@omne-harness/long-run'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import { sqlTxn } from './rows.ts'
import { PARTICIPANT, PROTOCOL } from './schema.ts'

export default {
  participant: PARTICIPANT,
  protocol: PROTOCOL,
  execute(facts, port) {
    if (facts['script'] !== 'write')
      return { kind: 'failed', diagnostic: 'unknown_long_run_script' }
    const result = commitWrite(sqlTxn(port), facts['command'] as unknown as WriteCommand)
    return { kind: 'participated', response: result as unknown as JsonValue }
  },
} satisfies ParticipantModule
