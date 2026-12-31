import { z } from 'zod'

const text = z.string().min(1)
const count = z.number().int().positive()
const adoption = z.strictObject({ owner: text, name: text, revision: text, digest: text })

const family = z.strictObject({
  limits: z.strictObject({
    toolArguments: z.strictObject({
      maxDepth: count,
      maxItems: count,
      maxMembers: count,
      maxNumberLength: count,
    }),
  }),
  margin: z.strictObject({
    percent: z.string().regex(/^(0|[1-9][0-9]*)$/),
    source: adoption,
  }),
})

export const modelRequestPreparationConfig = z.strictObject({
  maxCitedCalls: count,
  /** How long the upstream of a generation call may take, from the moment its request leaves. */
  generationDeadlineMs: count,
  /** How long a prepared generation request may wait in the host; past that it is not sent. */
  generationSendWithinMs: count,
  /** The most bytes the vectors of one embedding call take, as the transport is told. */
  maxVectorBytes: count,
  openai: family,
  anthropic: family,
  qwen: family,
  kimi: family,
  deepseek: family,
  glm: family,
  minimax: family,
  xiaomi: family,
  google: family,
  xai: family,
})

export type ModelRequestPreparationConfig = z.output<typeof modelRequestPreparationConfig>
