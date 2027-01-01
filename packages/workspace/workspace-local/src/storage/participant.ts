import {
  COPY_SCRIPTS,
  adoptSources,
  associateInstance,
  changeRelation,
  destroyWorkspace,
  dissociateInstance,
  noteUnrecorded,
  recordChange,
  registerWorkspace,
  setRulesReach,
  type WorkspaceTxn,
} from '@omne-harness/workspace'
import type { JsonValue } from '@omne-harness/sql-contract'
import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import { sqlTxn } from './facts.ts'
import { PARTICIPANT, PROTOCOL, type ScriptName } from './schema.ts'

/** The commands come from this member's own store adapter, so their shape is not parsed again here. */
const RUN: Record<ScriptName, (txn: WorkspaceTxn, command: never) => unknown> = {
  register: registerWorkspace,
  associate: associateInstance,
  dissociate: dissociateInstance,
  govern: changeRelation,
  'set-rules-reach': setRulesReach,
  destroy: destroyWorkspace,
  adopt: adoptSources,
  'record-change': recordChange,
  'note-unrecorded': noteUnrecorded,
  ...COPY_SCRIPTS,
}

export default {
  participant: PARTICIPANT,
  protocol: PROTOCOL,
  execute(facts, port) {
    const script = facts['script']
    if (typeof script !== 'string' || !Object.hasOwn(RUN, script))
      return { kind: 'failed', diagnostic: 'unknown_workspace_script' }
    const result = RUN[script as ScriptName](sqlTxn(port), facts['command'] as never)
    return { kind: 'participated', response: result as JsonValue }
  },
} satisfies ParticipantModule
