import { z } from 'zod'

const text = z.string().min(1)
const adoption = z.strictObject({ owner: text, name: text, revision: text, digest: text })

const modes = z.strictObject({
  permission: z.enum(['never', 'auto_permission', 'bypass-permissions']),
  environment: adoption,
  collaboration: z.enum(['co-work', 'auto-drive']),
})

/** What a deployment says of definitions; which definitions there are, it does not say here. */
export const agentAdoptionsConfig = z.strictObject({
  /** How a session of any definition runs, whoever brings the definition. */
  runtime: z.strictObject({ execution: adoption, entryContract: adoption, modes }),
  /** The definition a new session takes when none is named, for every way of making one. */
  defaultDefinition: text.optional(),
  /** The model a session starts with when neither its maker nor its definition names one. */
  initialModelSelection: z
    .strictObject({ name: text, reasoningEffort: text.optional() })
    .optional(),
})
export type AgentAdoptionsConfig = z.infer<typeof agentAdoptionsConfig>
export type DefinitionRuntime = AgentAdoptionsConfig['runtime']
