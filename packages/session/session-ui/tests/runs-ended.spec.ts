import { describe, expect, it, vi } from 'vitest'
import { runsEndedOf } from '../src/model/runs-ended.ts'
import type { SessionWorkspaces } from '../src/model/session-workspaces.ts'
import type { HistoryEntry } from '../src/model/content.ts'

const entry = (entryId: string, kind: string, payload: HistoryEntry['payload']): HistoryEntry => ({
  entryId,
  revision: entryId,
  kind,
  payload,
})

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

function workspacesWith(session: unknown) {
  const listeners = new Set<() => void>()
  const released = vi.fn()
  const driver = {
    getState: () => ({ session }),
    subscribe: (listener: () => void) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const workspaces = {
    acquire: () => ({ driver, release: released }),
    peek: (scope: string) => (scope === TENANT ? driver : undefined),
  } as unknown as SessionWorkspaces
  return { workspaces, listeners, released }
}

describe('which runs of a session have ended, as the page holds it', () => {
  it('a run whose end the open session log holds has ended; one still going, another session, and a tenant with no page have not', () => {
    const open = {
      kind: 'open',
      session: 'ses_a',
      content: {
        entries: [
          entry('1', 'run.started', { run: 'run_1' }),
          entry('2', 'run.terminal', { terminal: { run: 'run_1', outcome: 'cancelled' } }),
          entry('3', 'run.started', { run: 'run_2' }),
        ],
      },
    }
    const { workspaces } = workspacesWith(open)
    const runs = runsEndedOf(workspaces)
    expect([
      runs.ended(TENANT, 'ses_a', 'run_1'),
      runs.ended(TENANT, 'ses_a', 'run_2'),
      runs.ended(TENANT, 'ses_b', 'run_1'),
      runs.ended('other', 'ses_a', 'run_1'),
    ]).toEqual([true, false, false, false])
  })

  it('hears the page and lets go of it; a tenant it cannot read is not heard', () => {
    const { workspaces, listeners, released } = workspacesWith({ kind: 'none' })
    const runs = runsEndedOf(workspaces)
    const stop = runs.subscribe(TENANT, () => {})
    expect(listeners.size).toBe(1)
    stop()
    expect([listeners.size, released.mock.calls.length]).toEqual([0, 1])
    runs.subscribe('not-a-tenant', () => {})()
    expect(listeners.size).toBe(0)
  })
})
