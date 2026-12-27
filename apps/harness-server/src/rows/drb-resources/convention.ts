import type { Context } from '@deepseek-ai/cordis'
import type { Asker, Json } from '@omne-harness/drb-contract'
import { writeJsonText } from '@omne-harness/json-text'
import { access, tenantCodec, workspaceCodec, type Access } from '@omne-harness/legal-identity'
import { GUEST_TOOL_CATEGORY, GUEST_TOOL_PROGRAM_CALLS } from '@omne-harness/tool-host-local'
import type { ToolSourceEntry } from '@omne-harness/tool-contract/provider'
import {
  declarationOver,
  ROOT_PATH,
  type ConventionHere,
  type ConventionName,
  type ConventionOperation,
  type RelativePath,
  type WorkspaceConventions,
} from '@omne-harness/workspace-contract'
import type { ConventionTarget, WorkspaceMemberPorts } from '@omne-harness/workspace-drb'
import { workspaceConventionsKey } from '@omne-harness/workspace-cordis-contract/cordis'
import { listedEntry } from '../../entry/tool-entry-sources.ts'
import { domainCallerOf } from '../tool-bindings/domain-caller.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { folded, onDisk } from '../workspace/on-disk.ts'
import { conventionInterpreter } from '../workspace/plugin-reach-ports.ts'

export type ConventionSources = Readonly<{
  conventions(): Pick<WorkspaceConventions<unknown>, 'read'> | undefined
  /** The plugin that alone interprets a convention now, for this tenant; null when no single one does. */
  interpreterOf(asker: Access<unknown>, convention: ConventionName): string | null
  /** A tool as its source lists it to this asker now, or why it does not. */
  tool(asker: Access<unknown>, name: string): Promise<ToolSourceEntry | string>
  /** Whether nobody but the person acts here: their calls are calls of their own, which no setting for programs holds. */
  isPerson(asker: Access<unknown>): Promise<boolean>
}>

export const conventionSources = (ctx: Context): ConventionSources => ({
  conventions: () => ctx.get(workspaceConventionsKey, false),
  interpreterOf: conventionInterpreter(ctx),
  tool: (asker, name) => listedEntry(ctx, asker, name),
  isPerson: async ({ principal, tenant }) =>
    (await domainCallerOf(toolRuntimeHolder(ctx).verifier(), principal, tenant)) === undefined,
})

/** What is declared nearest over a directory. The same directory written in another way is that directory. */
async function declaredOver(
  root: string,
  declared: readonly ConventionHere[],
  directory: RelativePath,
): Promise<ConventionHere | null> {
  const within = `${folded(directory)}/`
  const maybe = declared.filter(
    ({ path }) => path === ROOT_PATH || within.startsWith(`${folded(path)}/`),
  )
  const placed = await Promise.all(
    maybe.map(async each => {
      const path = await onDisk(root, each.path)
      return path === null ? [] : [{ path, each }]
    }),
  )
  return declarationOver(placed.flat(), directory)?.each ?? null
}

const missing = (condition: string, next: string, parameters: Json | null = null) =>
  ({ kind: 'missing', parameters, condition, next }) as const

function targetIn(
  entry: ToolSourceEntry,
  { tool, command: named }: ConventionOperation,
  plugin: string,
  isPerson: boolean,
): ConventionTarget {
  const { capability, definition } = entry
  if (capability.category !== GUEST_TOOL_CATEGORY || capability.name !== plugin)
    return missing(
      `${tool} is no tool of the plugin ${plugin}, which interprets this convention`,
      `Tell the person: ${plugin} has to name a tool of its own`,
    )
  const commands = definition.kind === 'commands' ? definition.commands : []
  const command = commands.find(({ name }) => name === named)
  if (command?.parameters.kind !== 'declared')
    return missing(`${tool} has no command ${named}`, `Tell the person: ${plugin} is not right`)
  const parameters = JSON.parse(writeJsonText(command.parameters.value.schema)) as Json
  if (isPerson || definition.programmable === true) return { kind: 'open', parameters }
  const instead = `call ${tool} ${named} yourself with Tools`
  return command.program?.kind === 'open'
    ? missing(
        `a DRB does it as a program call, and program calls of the tools of the plugin ${plugin} are not allowed`,
        `A person allows them in the settings of the plugin ${plugin}: ${GUEST_TOOL_PROGRAM_CALLS.title} (${GUEST_TOOL_PROGRAM_CALLS.id}). Until then ${instead}`,
        parameters,
      )
    : missing(
        `a DRB does it as a program call, and ${tool} does not say that it answers one whole value`,
        `The plugin has to write programmable: true. Until then ${instead}`,
        parameters,
      )
}

/** The convention in effect where a member is, with each operation joined to the tool it names as that stands for the asker now. */
export function conventionBrought(sources: ConventionSources): WorkspaceMemberPorts['brought'] {
  return async (asker: Asker, { workspace, instance, root }, directory) => {
    const tenant = tenantCodec.parse(asker.tenant)
    const id = workspaceCodec.parse(workspace)
    if (!tenant.ok || !id.ok) return null
    const who = access(asker.principal, tenant.value)
    const here = await sources.conventions()?.read(who, { workspace: id.value, instance }, [])
    if (here?.kind !== 'read' || here.declared.kind !== 'read') return null
    const over = await declaredOver(root, here.declared.directories, directory)
    if (over?.standing.kind !== 'in-effect') return null
    const { convention, interpretation } = over.standing
    const { title, operations = [] } = interpretation
    if (operations.length === 0) return null
    const plugin = sources.interpreterOf(who, convention)
    if (plugin === null) return null
    const isPerson = await sources.isPerson(who)
    const joined = operations.map(async operation => {
      const entry = await sources.tool(who, operation.tool)
      const target =
        typeof entry === 'string'
          ? missing(
              `the tool ${operation.tool} that does it is not here now: ${entry}`,
              `See with OmneExtensions show how the plugin ${plugin} stands`,
            )
          : targetIn(entry, operation, plugin, isPerson)
      return { operation, target }
    })
    return { convention, title, operations: await Promise.all(joined) }
  }
}
