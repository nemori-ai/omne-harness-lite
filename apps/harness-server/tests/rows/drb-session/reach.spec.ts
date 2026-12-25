import { describe, expect, it } from 'vitest'
import type { DrbId } from '@omne-harness/drb-contract'
import type { SessionStands } from '../../../src/rows/drb-session/session-side.ts'
import { followReach, reachOf } from '../../../src/rows/drb-session/reach.ts'

const facts = (drb: string | null, archived = false): SessionStands => ({
  kind: 'there',
  archived,
  busy: false,
  selected: drb === null ? { kind: 'none', emptied: false } : { kind: 'drb', drb: drb as DrbId },
})

describe('what a session reaches when a committed batch may have changed it', () => {
  it('reads it from the state of the session, and nothing from a batch that cannot change it', () => {
    const cases = [
      [['session.workspace-changed'], facts('drb_b'), 'drb_b'],
      [['session.workspace-changed'], facts(null), null],
      [['session.created'], facts('drb_b'), 'drb_b'],
      [['session.unarchived'], facts('drb_b'), 'drb_b'],
      [['session.archived'], facts('drb_b', true), null],
      [['session.workspace-changed'], facts('drb_b', true), null],
      [['session.archived'], { kind: 'absent' }, null],
      [['run.terminal'], facts('drb_b'), undefined],
    ] as const
    expect(cases.map(([kinds, work]) => reachOf(kinds, work))).toEqual(cases.map(each => each[2]))
  })
})

describe('following what sessions reach', () => {
  it('reads the session only for a batch whose kinds may change what it reaches', async () => {
    let listener: ((...args: unknown[]) => void) | undefined
    const ctx = {
      on: (_name: string, handler: (...args: unknown[]) => void) => {
        listener = handler
      },
      get: () => undefined,
    } as unknown as Parameters<typeof followReach>[0]
    const read: string[] = []
    const reads = {
      system: 'drb',
      session: {
        stands: async (_tenant: unknown, session: string) => {
          read.push(session)
          return { kind: 'unavailable', reason: 'away' }
        },
      },
    } as unknown as Parameters<typeof followReach>[1]
    followReach(ctx, reads, { kind: 'system', component: 'drb' })
    listener?.('tenant', 's-run', 1, 'evidence', ['run.terminal', 'message.assistant'])
    listener?.('tenant', 's-archived', 1, 'evidence', ['session.archived'])
    await new Promise(resolve => setTimeout(resolve, 10))
    expect(read).toEqual(['s-archived'])
  })
})
