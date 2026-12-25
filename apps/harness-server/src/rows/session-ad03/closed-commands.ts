import type { Context } from '@deepseek-ai/cordis'
import type { Access } from '@omne-harness/legal-identity'
import type { SessionModesPluginInput } from '@omne-harness/session-adapters/cordis'
import { succeed } from '@omne-harness/operation-result'
import type { ClosedCommand } from '@omne-harness/session-adapters'
import type { ResidentTool, SessionAccess } from '@omne-harness/session-contract'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import { closedCommands, SESSION } from '../../entry/command-conditions.ts'
import { conditionsOf } from '../../entry/command-conditions-point.ts'
import { sessionCommandReadsOf } from '../../entry/session-interaction.ts'
import { releaseDefinitionOf, releaseOf } from '../../entry/tool-release.ts'
import { recordedHeldTool } from '../tool-host/held-recorded.ts'

/** The definitions of the tools a session keeps: of the release, carried by the resident, or the version of a tenant's tool it took. Undefined while it keeps a tool and the release cannot be trusted; a tool whose definition cannot be read now is left out. */
export async function residentDefinitions(
  ctx: Context,
  access: Access<unknown>,
  residents: readonly ResidentTool[],
): Promise<readonly ToolDefinition[] | undefined> {
  if (residents.length === 0) return []
  if (releaseOf(ctx).kind !== 'trusted') return undefined
  const found: ToolDefinition[] = []
  for (const resident of residents) {
    const carried = resident.definition
    const known =
      carried?.kind === 'string'
        ? (JSON.parse(carried.value) as ToolDefinition)
        : (releaseDefinitionOf(ctx, resident.capability) ??
          (await recordedHeldTool(ctx, access, resident))?.knownDefinition)
    if (known !== undefined) found.push(known)
  }
  return found
}

const NO_LIST = { kind: 'unavailable', diagnostic: 'the session says this alone' } as const

/** What the session modes block lists as closed: the commands its own facts close, of the tools it keeps. */
export function sessionClosedCommands(
  ctx: Context,
): NonNullable<SessionModesPluginInput['closed']> {
  return async ({ access, residents, interaction }) => {
    const definitions = await residentDefinitions(ctx, access, residents)
    if (definitions === undefined) return undefined
    const reads = {
      interaction: async () => succeed(interaction),
      listed: async () => NO_LIST,
      conditions: conditionsOf(ctx),
    }
    return closedCommands(reads, access, definitions, [SESSION])
  }
}

/** The commands of the tools a session keeps that whoever answers these needs closes now. Undefined: it cannot be told. */
export async function closedByLists(
  ctx: Context,
  access: SessionAccess<unknown>,
  residents: readonly ResidentTool[],
  needs: readonly string[],
): Promise<readonly ClosedCommand[] | undefined> {
  const definitions = await residentDefinitions(ctx, access, residents)
  if (definitions === undefined) return undefined
  return closedCommands(sessionCommandReadsOf(ctx), access, definitions, needs)
}
