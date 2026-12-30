import type { Context } from '@deepseek-ai/cordis'
import type { ReasoningEffort } from '@omne-harness/model-contract'
import type { createModelsAsking, ModelResultSessions } from '@omne-harness/model-tools'

/** Where the rows that send a result into a session put their port; absent until one does. */
export type ModelToolsHolder = {
  sessions: ModelResultSessions | null
  /** The effort a chat of Models asks its model for; null leaves it to the model's own default. */
  chatEffort: ReasoningEffort | null
  /** Asks a model for a caller that is no tool call; null while the row does not stand. */
  asking: ReturnType<typeof createModelsAsking> | null
}
const holders = new WeakMap<object, ModelToolsHolder>()
export function modelToolsHolder(ctx: Context): ModelToolsHolder {
  const root = ctx.root as object
  const found = holders.get(root)
  if (found !== undefined) return found
  const made: ModelToolsHolder = { sessions: null, chatEffort: null, asking: null }
  holders.set(root, made)
  return made
}
