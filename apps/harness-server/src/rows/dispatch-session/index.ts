import {
  createContextCopies,
  createDispatchSessions,
  dispatchInputSources,
} from '@omne-harness/dispatch-session'
import type { DrbServices } from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { sessionInputSourcesKey, sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import { DISPATCH_PRINCIPAL_KEY } from '../../entry/dispatch-principal.ts'
import { defineRow } from '../../row.ts'
import { definitionMappingsKey } from '../agent-adoptions/definition-mappings.ts'
import { DISPATCH_COMPONENT } from '../authorization/grants.ts'
import { dispatchHolder } from '../dispatch/holder.ts'
import { sessionModesInstallationKey } from '../session-ad03/modes.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import type { SessionId } from '@omne-harness/session-contract'
import { lastTurnOf } from '../tenant-assets/turn.ts'
import { drbTargets } from '../drb-session/targets.ts'
import { workspaceTargets } from '../session-access/workspace-targets.ts'
import { sessionWorkingDirectoryKey } from '../session-ad03/working-directory.ts'
import { createAttachedWorkspaces } from './attached-workspaces.ts'
import { defaultModelsOf, sessionCallsOf } from './calls.ts'

/** Dispatch's side that knows Session: its three input sources, the session port and the context copies of the provider. */
export const dispatchSessionRow = defineRow({
  row: 'dispatch-session',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [
      sessionKey,
      sessionInputSourcesKey,
      definitionMappingsKey,
      sessionModesInstallationKey,
      DISPATCH_PRINCIPAL_KEY,
    ],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx) {
    const holder = dispatchHolder(ctx)
    const calls = sessionCallsOf(ctx, {
      system: ctx.get(DISPATCH_PRINCIPAL_KEY) as unknown,
      workPrincipals: () => toolRuntimeHolder(ctx).workPrincipals(),
    })
    const sessions = createDispatchSessions(calls)
    const copies = createContextCopies(calls)
    ctx.inject([sessionInputSourcesKey], child => {
      for (const source of dispatchInputSources(DISPATCH_COMPONENT))
        child[sessionInputSourcesKey].register(source)
    })
    const workspaces = createAttachedWorkspaces({
      async asSession(tenant, session) {
        const issued = await toolRuntimeHolder(ctx)
          .workPrincipals()
          ?.forSession({ actor: 'maintainer', tenant, session: session as SessionId })
        return issued !== undefined && 'ok' in issued ? { principal: issued.ok } : null
      },
      async standing({ principal, tenant, session }) {
        const work = await calls.work({ tenant, session: session as SessionId })
        const directory = ctx.get(sessionWorkingDirectoryKey, false)
        if (work.kind !== 'read' || work.value === null || directory === undefined) return undefined
        const at = await directory.inForce({ principal, tenant, snapshot: work.value })
        return 'unavailable' in at ? undefined : at
      },
      targets: { workspaces: () => workspaceTargets(ctx), drbs: () => drbTargets(ctx) },
      drb: () => ctx.get(drbKey, false) as DrbServices | undefined,
    })
    holder.sessions = sessions
    holder.workspaces = workspaces
    holder.copies = copies
    holder.turns = (tenant, session) => lastTurnOf(ctx, tenant, session as SessionId)
    const defaults = defaultModelsOf(
      () => ctx.get(definitionMappingsKey),
      (tenant, session) => lastTurnOf(ctx, tenant, session),
    )
    holder.defaultModels = defaults
    return {
      async stop() {
        if (holder.sessions === sessions) holder.sessions = null
        if (holder.copies === copies) holder.copies = null
        if (holder.workspaces === workspaces) holder.workspaces = null
        holder.turns = null
        if (holder.defaultModels === defaults) holder.defaultModels = null
        return { kind: 'settled' }
      },
    }
  },
})
