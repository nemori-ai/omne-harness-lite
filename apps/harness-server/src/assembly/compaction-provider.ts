import { createHash } from 'node:crypto'

export const DEFAULT_COMPACTION_BINDING = Object.freeze({
  authority: 'context-compaction/default',
  adoption: Object.freeze({
    owner: '@omne-harness/context-compaction',
    name: 'state-folded-wz',
    revision: '1',
    digest: createHash('sha256')
      .update(
        'state-folded-wz/1:trajectory-8.5:dialogue-3.0:history-post-13.8:map-2.0:receipt-0.14:handoff-0.05',
      )
      .digest('hex'),
  }),
})
