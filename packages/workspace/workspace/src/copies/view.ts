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

/** Why it does not land: it waits for a person, or as its agent said at the end of its last round. */
export const putOffIn = ({ state, more: { said, held } }: CopyRecord): string | null => {
  if (state.kind !== 'open' && state.kind !== 'rework') return null
  return held ?? (said?.kind === 'put-off' ? said.reason : null)
}
