import {
  COMPACTION_PARAMETERS,
  createDefaultCompactionExecutor,
  DEFAULT_COMPACTION_CONFIGURATION,
} from '@omne-harness/context-compaction'
import type { ModelPreparationResources } from '@omne-harness/model-contract'
import { modelPreparationResourcesKey } from '@omne-harness/model-cordis-contract/cordis'
import { z } from 'zod'
import {
  CompactionModelEvidence,
  compactionModelEvidenceKey,
} from '../../model/compaction-evidence.ts'
import { CompactionParameters, compactionParametersKey } from '../../model/compaction-parameters.ts'
import { createContextCompactionRow } from './index.ts'
import { DEFAULT_COMPACTION_BINDING } from '../../assembly/compaction-provider.ts'

const HANDOFF_PARAMETERS = ['handoffDistortionThreshold', 'handoffSteps'] as const
const TUNED = COMPACTION_PARAMETERS.filter(name => !HANDOFF_PARAMETERS.some(own => own === name))

/** When a session hands its work on: whichever of the two is reached first. */
const rowConfig = z.strictObject({
  handoff: z
    .strictObject({
      distortionThreshold: z.number().positive().lt(1),
      steps: z.int().positive(),
    })
    .optional(),
  /** The other parameters of the compaction, each by its name; what is not named keeps its default. */
  tuning: z.partialRecord(z.enum(TUNED), z.number()).optional(),
})

export const contextCompactionRow = createContextCompactionRow({
  binding: DEFAULT_COMPACTION_BINDING,
  inject: [modelPreparationResourcesKey],
  provides: [compactionModelEvidenceKey, compactionParametersKey],
  Config: rowConfig,
  executor(ctx, store, access, config) {
    const { handoff, tuning } = config as z.output<typeof rowConfig>
    const configuration = {
      ...DEFAULT_COMPACTION_CONFIGURATION,
      ...tuning,
      ...(handoff && {
        handoffDistortionThreshold: handoff.distortionThreshold,
        handoffSteps: handoff.steps,
      }),
    }
    const executor = createDefaultCompactionExecutor({
      store,
      resources: ctx.get(modelPreparationResourcesKey) as ModelPreparationResources<unknown>,
      access,
      configuration,
    })
    new CompactionModelEvidence(ctx, executor)
    new CompactionParameters(ctx, configuration)
    return executor
  },
})
