import { createDefaultCompactionExecutor } from '@omne-harness/context-compaction'
import type { ModelPreparationResources } from '@omne-harness/model-contract'
import { modelPreparationResourcesKey } from '@omne-harness/model-cordis-contract/cordis'
import {
  CompactionModelEvidence,
  compactionModelEvidenceKey,
} from '../../model/compaction-evidence.ts'
import { createContextCompactionRow } from './index.ts'
import { DEFAULT_COMPACTION_BINDING } from '../../assembly/compaction-provider.ts'

export const contextCompactionRow = createContextCompactionRow({
  binding: DEFAULT_COMPACTION_BINDING,
  inject: [modelPreparationResourcesKey],
  provides: [compactionModelEvidenceKey],
  executor(ctx, store, access) {
    const executor = createDefaultCompactionExecutor({
      store,
      resources: ctx.get(modelPreparationResourcesKey) as ModelPreparationResources<unknown>,
      access,
    })
    new CompactionModelEvidence(ctx, executor)
    return executor
  },
})
