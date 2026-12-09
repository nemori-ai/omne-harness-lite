import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionModesPluginInput } from '@omne-harness/session-adapters/cordis'
import type { ResidentTool } from '@omne-harness/session-contract'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import { closedCommands } from '../../entry/meta-capabilities.ts'
import { releaseDefinitionOf, releaseOf } from '../../entry/tool-release.ts'
import { recordedHeldTool } from '../tool-host/held-recorded.ts'

/** The definitions of the tools a session keeps: of the release, carried by the resident, or the version of a tenant's tool it took. Undefined while the release cannot be trusted; a tool whose definition cannot be read now is left out. */
export async function residentDefinitions(
  ctx: Context,
  tenant: TenantId,
  residents: readonly ResidentTool[],
): Promise<readonly ToolDefinition[] | undefined> {
  if (releaseOf(ctx).kind !== 'trusted') return undefined
  const found: ToolDefinition[] = []
  for (const resident of residents) {
    const carried = resident.definition
    const known =
      carried?.kind === 'string'
        ? (JSON.parse(carried.value) as ToolDefinition)
        : (releaseDefinitionOf(ctx, resident.capability) ??
          (await recordedHeldTool(ctx, { principal: undefined, tenant }, resident))
            ?.knownDefinition)
    if (known !== undefined) found.push(known)
  }
  return found
}

/** What the session modes block lists as closed: the commands its own facts close, of the tools it keeps. */
export function sessionClosedCommands(
  ctx: Context,
): NonNullable<SessionModesPluginInput['closed']> {
  return async ({ access, residents, interaction }) => {
    const definitions = await residentDefinitions(ctx, access.tenant, residents)
    return definitions === undefined
      ? undefined
      : closedCommands(definitions, interaction, 'session')
  }
}
