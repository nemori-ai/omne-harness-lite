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
