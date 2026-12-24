import {
  adoptSelection,
  adjustDrb,
  attach,
  closeDrb,
  createDrb,
  dropOutbox,
  endAttach,
  keep,
  noteRecord,
  recordOperation,
  sleepDrb,
  writePending,
  writeSubscription,
  type DrbTxn,
} from '@omne-harness/drb'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import { sqlTxn } from './facts.ts'
import { PARTICIPANT, PROTOCOL, SCRIPTS, type ScriptName } from './schema.ts'

/** The commands come from this member's own store adapter, so their shape is not parsed again here. */
const RUN: Record<ScriptName, (txn: DrbTxn, command: never) => unknown> = {
  create: createDrb,
  adjust: adjustDrb,
  sleep: sleepDrb,
  operation: recordOperation,
  note: noteRecord,
  close: closeDrb,
  pending: writePending,
  dropOutbox,
  attach,
  attachEnd: endAttach,
  keep,
  adopt: adoptSelection,
  subscription: writeSubscription,
}

export default {
  participant: PARTICIPANT,
  protocol: PROTOCOL,
  execute(facts, port) {
    const script = facts['script']
    if (!SCRIPTS.includes(script as ScriptName))
      return { kind: 'failed', diagnostic: 'unknown_drb_script' }
    const result = RUN[script as ScriptName](sqlTxn(port), facts['command'] as never)
    return { kind: 'participated', response: (result ?? null) as JsonValue }
  },
} satisfies ParticipantModule
