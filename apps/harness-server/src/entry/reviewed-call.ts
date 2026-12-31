import { writeJsonText } from '@omne-harness/json-text'
import {
  decodeCommandCallText,
  toolConsequenceOf,
  type ToolConsequence,
  type ToolDefinition,
} from '@omne-harness/tool-contract'

export type ReviewedCall = Readonly<{
  tool: string
  command: string | null
  arguments: string
  declared?: ToolConsequence
}>
const declaredOf = (definition: ToolDefinition, command: string | null) => {
  const declared = toolConsequenceOf(definition, command)
  return declared === undefined ? {} : { declared }
}

/** The argument a command chooses its gate by: it says where the call wants to go, and nothing of what it does. */
function choosing(definition: ToolDefinition, command: string): string | undefined {
  if (definition.kind !== 'commands') return undefined
  const release = definition.commands.find(({ name }) => name === command)?.release
  return release !== undefined && 'gates' in release ? release.select.field : undefined
}

/** A call as it is given to be looked at: without the reason the agent gave, and without what only chooses the gate. */
export function reviewedCall(
  definition: ToolDefinition,
  effectiveArguments: string,
): ReviewedCall | null {
  const tool = definition.name
  if (definition.kind === 'function')
    return {
      tool,
      command: null,
      arguments: effectiveArguments,
      ...declaredOf(definition, null),
    }
  const call = decodeCommandCallText(definition, effectiveArguments)
  if ('failure' in call) return null
  const { command, params } = call.ok
  const field = choosing(definition, command)
  const entries = params.entries.filter(({ key }) => key !== field)
  return {
    tool,
    command,
    arguments: writeJsonText({ ...params, entries }),
    ...declaredOf(definition, command),
  }
}

/** A call that is asked about for where it connects: the destination is what is looked at, and the call only what runs. */
export function connecting({ tool, command, arguments: given }: ReviewedCall, target: string) {
  const { script } = JSON.parse(given) as { script?: unknown }
  const running =
    typeof script === 'string' ? script : [tool, command, given].filter(Boolean).join(' ')
  return { tool, command, arguments: '{}', target, running }
}
