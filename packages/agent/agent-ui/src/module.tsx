import type { ReactNode } from 'react'
import { agentProtocol } from '@omne-harness/agent-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import { needProtocol, serviceKey } from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { LoopDriver, type AgentClient } from './model/loop-driver.ts'
import { agentParts } from './parts.ts'
import { SessionLoop } from './view/session-loop.tsx'

/** How to draw the loop of one session: whose, and whether a session that runs once shows the run that ended. */
export type SessionLoopView = Readonly<{
  draw(input: Readonly<{ tenant: string; session: string; ended: boolean }>): ReactNode
}>

export const sessionLoopViewKey = serviceKey<SessionLoopView>('agent.session-loop')

type UiModule = ReturnType<typeof defineUiModule>

/** Offers the drawing of a session's loop; who shows it where is the assembly's to say, this module knows no other. */
export function createAgentUiModule(): UiModule {
  return defineUiModule({
    name: 'agent-ui',
    needs: { agent: needProtocol<AgentClient>(agentProtocol) },
    apply(shell, { agent: client }, provide) {
      for (const part of agentParts) part.declare(shell)
      const drivers = new Map<string, LoopDriver>()
      const driverOf = (scope: string, session: string): LoopDriver | undefined => {
        const tenant = readTenantText(scope)
        if (tenant === undefined) return undefined
        const key = JSON.stringify([scope, session])
        const held = drivers.get(key) ?? new LoopDriver({ client, tenant, session })
        drivers.set(key, held)
        return held
      }
      provide(sessionLoopViewKey, {
        draw: ({ tenant, session, ended }) => {
          const driver = driverOf(tenant, session)
          return driver === undefined ? null : <SessionLoop driver={driver} ended={ended} />
        },
      })
      return () => drivers.clear()
    },
  })
}
