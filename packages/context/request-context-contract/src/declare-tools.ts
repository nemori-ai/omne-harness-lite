import type { ToolDeclaration } from '@omne-harness/model-contract'
import { toolDeclarationOf } from '@omne-harness/tool-contract'
import type { ToolAdoption } from './values.js'
import { digest } from './internal.js'
export type { ToolCommandSelection, ToolRoute, ToolDeclarationSet } from './values.js'
import type { ToolRoute, ToolDeclarationSet } from './values.js'
export function declareTools(tools: readonly ToolAdoption[]): ToolDeclarationSet {
  const direct: ToolDeclaration[] = []
  const programmatic: ToolDeclaration[] = []
  const routes: ToolRoute[] = []
  const resident = tools
    .filter(x => x.resident)
    .sort((a, b) =>
      a.availability.definition.name.localeCompare(b.availability.definition.name, 'en'),
    )
  for (const adopted of resident) {
    const def = adopted.availability.definition
    const declaration: ToolDeclaration = toolDeclarationOf(def)
    direct.push(declaration)
    if (def.programmable === true) programmatic.push(declaration)
    routes.push({
      declared: declaration.name,
      tool: def.adoption,
      binding: adopted.binding,
      selection:
        def.kind === 'function'
          ? { kind: 'none' }
          : {
              kind: 'argument',
              encoding: def.encoding,
              commands: def.commands.map(command => command.name),
            },
    })
  }
  return { direct, programmatic, routes, digest: digest({ direct, programmatic, routes }) }
}
