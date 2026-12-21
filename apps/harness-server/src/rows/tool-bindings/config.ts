import { z } from 'zod'
import { toolsCapabilityConfig } from './tools-capability.ts'
import { webBindingConfig } from './web.ts'

const positive = z.number().int().positive().max(2_147_483_647)
export const toolBindingsConfig = z
  .strictObject({
    tools: toolsCapabilityConfig.optional(),
    web: webBindingConfig.optional(),
    sources: z.strictObject({ resultMaxBytes: positive, listTimeoutMs: positive }).optional(),
  })
  .default({})
