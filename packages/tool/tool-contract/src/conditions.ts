import type { ToolCallConditions, ToolDefinition } from './definitions.ts'

type Conditioned = Readonly<{ conditions?: ToolCallConditions }>

const unmet = (declared: Conditioned | undefined, held: ReadonlySet<string>): readonly string[] =>
  (declared?.conditions ?? []).filter(name => !held.has(name))

/** The declared conditions that are not among the names the consumer says hold where the call is made. */
export function unmetConditions(
  definition: ToolDefinition,
  command: string | null,
  held: ReadonlySet<string>,
): readonly string[] {
  if (definition.kind === 'function') return unmet(definition, held)
  return unmet(
    definition.commands.find(entry => entry.name === command),
    held,
  )
}
