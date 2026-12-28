import type { CopyView } from '@omne-harness/workspace-contract'
import type { CopyRecord } from '../copy-txn.ts'
import { workspaceOf } from './places.ts'

export const viewOf = (record: CopyRecord): CopyView => ({
  copy: record.copy,
  workspace: workspaceOf(record.workspace),
  source: record.origin.source,
  line: record.origin.line,
  name: record.origin.name,
  state: record.state,
  why: record.why,
  directory: record.directory,
  changedAtMs: record.changedAtMs,
})

/** Why it does not land, as its agent said at the end of its last round. */
export const putOffIn = ({ state, more: { said } }: CopyRecord): string | null =>
  said?.kind === 'put-off' && (state.kind === 'open' || state.kind === 'rework')
    ? said.reason
    : null
