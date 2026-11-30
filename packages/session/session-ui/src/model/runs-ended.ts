import { readTenantText } from '@omne-harness/public-contract'
import { terminalOf } from './content.ts'
import type { SessionWorkspaces } from './session-workspaces.ts'

/** Which runs of a session have ended as the page already holds it: those whose end the open session's log read so far has. */
export type SessionRunsEnded = Readonly<{
  subscribe: (tenant: string, listener: () => void) => () => void
  ended: (tenant: string, session: string, run: string) => boolean
}>

const NOTHING = (): void => {}

export function runsEndedOf(workspaces: SessionWorkspaces): SessionRunsEnded {
  return {
    subscribe: (tenant, listener) => {
      const owner = readTenantText(tenant)
      if (owner === undefined) return NOTHING
      const lease = workspaces.acquire(tenant, owner)
      const stop = lease.driver.subscribe(listener)
      return () => {
        stop()
        lease.release()
      }
    },
    ended: (tenant, session, run) => {
      const state = workspaces.peek(tenant)?.getState().session
      return (
        state?.kind === 'open' &&
        state.session === session &&
        state.content.entries.some(entry => terminalOf(entry)?.run === run)
      )
    },
  }
}
