import {
  actionReviewerKey,
  actionReviewerPlugin,
} from '@omne-harness/authorization-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { defineRow } from '../../row.ts'

/** Where the one is put who looks at an action before a person is asked. */
export const actionReviewerRow = defineRow({
  row: 'action-reviewer',
  implementation: 'real',
  swap: 'rerun',
  manifest: { provides: [actionReviewerKey], injects: [dynamisKey], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: { ...actionReviewerPlugin, name: 'action-reviewer' },
})
