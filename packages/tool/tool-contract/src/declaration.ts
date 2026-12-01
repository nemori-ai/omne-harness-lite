import type { JsonValue } from '@omne-harness/json-text'
import type { ToolUsage } from './authoring.ts'
import { commandCallSchema, commandMenu } from './command-call.ts'
import type { ToolDefinition } from './definitions.ts'
import { declaredReturn } from './return-description.ts'

export type ToolDeclarationText = Readonly<{
  name: string
  description: string
  argumentsSchema: JsonValue
}>

export function toolDeclarationOf(definition: ToolDefinition): ToolDeclarationText {
  return definition.kind === 'function'
    ? {
        name: definition.name,
        description: `${definition.description}\n\n${declaredReturn(definition.returns)}`,
        argumentsSchema: definition.parameters.schema,
      }
    : {
        name: definition.name,
        description: `${definition.description}\n\n${commandMenu(definition)}`,
        argumentsSchema: commandCallSchema(definition),
      }
}

export type ToolUsageRefusal = 'unknown-command' | 'command-required' | 'executor-owned'

export function toolUsageOf(
  definition: ToolDefinition,
  command: string | null,
): ToolUsage | ToolUsageRefusal {
  if (definition.kind === 'function')
    return command !== null
      ? 'unknown-command'
      : {
          definition: definition.adoption,
          command: null,
          description: definition.description,
          parameters: definition.parameters,
          returns: definition.returns,
        }
  if (command === null) return 'command-required'
  const found = definition.commands.find(candidate => candidate.name === command)
  if (found === undefined) return 'unknown-command'
  if (found.parameters.kind !== 'declared') return 'executor-owned'
  return {
    definition: definition.adoption,
    command: found.name,
    description: found.summary,
    parameters: found.parameters.value,
    returns: found.returns,
  }
}
