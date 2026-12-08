import type { ReactNode } from 'react'
import { agentProtocol } from '@omne-harness/agent-protocol'
import { readTenantText } from '@omne-harness/public-contract'
import { needProtocol, serviceKey } from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import { LoopDriver, type AgentClient } from './model/loop-driver.ts'
import { agentParts } from './parts.ts'
import {
  SessionLoop,
  SessionLoopRow,
  type OnDispatched,
  type OnSelect,
} from './view/session-loop.tsx'

type Whose = Readonly<{ tenant: string; session: string }>

/** How to draw the loop of one session, whole or as one row, and what the drawing tells the one who placed it. */
export type SessionLoopView = Readonly<{
  draw(
    input: Whose & Readonly<{ ended: boolean; onDispatched?: OnDispatched; onSelect?: OnSelect }>,
  ): ReactNode
  row(input: Whose & Readonly<{ onRunning?: (running: boolean) => void }>): ReactNode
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
        draw: ({ tenant, session, ended, onDispatched, onSelect }) => {
          const driver = driverOf(tenant, session)
          return driver === undefined ? null : (
            <SessionLoop
              driver={driver}
              ended={ended}
              onDispatched={onDispatched}
              onSelect={onSelect}
            />
          )
        },
        row: ({ tenant, session, onRunning }) => {
          const driver = driverOf(tenant, session)
          return driver === undefined ? null : (
            <SessionLoopRow driver={driver} onRunning={onRunning} />
          )
        },
      })
      return () => drivers.clear()
    },
  })
}
