import type { ToolConsequence, ToolDefinition, ToolImplementationShape } from './definitions.ts'

/** Whether the call named here is declared read-only. Anything not declared so has effects. */
export function isReadOnlyCall(
  definition: Pick<ToolDefinition, 'kind'> & ToolImplementationShape,
  command: string | null,
): boolean {
  if (definition.kind !== 'commands') return command === null && definition.readOnly === true
  return definition.commands.find(entry => entry.name === command)?.readOnly === true
}

/** At least how bad doing it is, by its author: `lasting` cannot be taken back, `grave` is a great loss besides. */
export function toolConsequenceOf(
  definition: ToolDefinition,
  command: string | null,
): ToolConsequence | undefined {
  if (definition.kind !== 'commands') return command === null ? definition.consequence : undefined
  return definition.commands.find(entry => entry.name === command)?.consequence
}
