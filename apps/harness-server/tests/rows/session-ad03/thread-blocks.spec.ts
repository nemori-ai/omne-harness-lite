import { Context } from '@deepseek-ai/cordis'
import { readJsonText } from '@omne-harness/json-text'
import { handoffLimitKey, type HandoffLimit } from '@omne-harness/session-adapters/cordis'
import type { BackgroundCallRecord } from '@omne-harness/session-contract'
import { memoryAccess } from '@omne-harness/session-contract/testing'
import {
  SESSION_BLOCK_BYTES,
  sessionKey,
  type SessionBlockWork,
} from '@omne-harness/session-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'
import { backgroundCallsBlock, lineageBlock } from '../../../src/rows/session-ad03/thread-blocks.ts'

const LIMITS = {
  maxBytes: 4096,
  maxDepth: 8,
  maxItems: 64,
  maxMembers: 64,
  maxStringLength: 512,
  maxNumberLength: 32,
}
const TELLING = {
  told: { recentSessions: 8, backgroundCalls: 10, charactersOfEach: 80 },
  pageBytes: 65_536,
}
type Written = Readonly<{ kind: string; ordinal: number; at: string }>
const at = (minute: number) => new Date(Date.UTC(2026, 11, 27, 1, minute)).toISOString()

/** The blocks over a log that gives two entries a page, and how often it was read. */
function over(
  log: readonly Written[],
  {
    broken = false,
    lifted = async () => false,
  }: { broken?: boolean; lifted?: HandoffLimit<unknown>['lifted'] } = {},
  telling = TELLING,
) {
  let reads = 0
  const pages = new Map<string, readonly Written[]>()
  const page = (rows: readonly Written[]) => {
    reads += 1
    if (broken) return { failure: { kind: 'unavailable' } }
    const cursor = `c${String(reads)}`
    pages.set(cursor, rows.slice(2))
    const entries = rows.slice(0, 2).map(({ kind, ordinal, at: written }) => {
      const read = readJsonText(JSON.stringify({ ordinal }), LIMITS)
      if (read.kind !== 'ok') throw new Error(read.kind)
      return { kind, at: written, payload: read.value }
    })
    return { ok: { entries, exhausted: rows.length <= 2, next: rows.length <= 2 ? null : cursor } }
  }
  const history = {
    async begin({ kinds, direction }: { kinds: readonly string[]; direction: string }) {
      const rows = log.filter(({ kind }) => kinds.includes(kind))
      return page(direction === 'backward' ? rows.toReversed() : rows)
    },
    next: async ({ cursor }: { cursor: string }) => page(pages.get(cursor) ?? []),
  }
  const ctx = {
    get: (key: string) => (key === handoffLimitKey ? { now: { most: 5, lifted } } : undefined),
    intercept: () => ({ get: (key: string) => (key === sessionKey ? { history } : undefined) }),
  } as unknown as Context
  return {
    lineage: lineageBlock(ctx, telling),
    calls: backgroundCallsBlock(ctx, telling),
    reads: () => reads,
  }
}

const access = memoryAccess('thread-blocks')
const inSession = (ordinal: number, more: Partial<SessionBlockWork> = {}) =>
  ({
    ...(ordinal === 1 ? {} : { segment: { ordinal, from: '9' } }),
    ...more,
  }) as unknown as SessionBlockWork
const created = { kind: 'session.created', ordinal: 1, at: at(0) }
const openings = (last: number): Written[] => [
  created,
  ...Array.from({ length: last - 1 }, (_, n) => ({
    kind: 'session.opened',
    ordinal: n + 2,
    at: at(n + 2),
  })),
]

describe('what a session is told of the sessions before it (C6)', () => {
  it('is nothing in the first one, and no read of the log', async () => {
    const w = over(openings(1))
    expect(await w.lineage.read(access, inSession(1))).toBeNull()
    expect(w.reads()).toBe(0)
  })

  it('is which one this is, when each began and ended, and how to look back', async () => {
    const w = over(openings(3))
    expect(await w.lineage.read(access, inSession(3))).toMatchObject({
      conversation: access.session,
      this_session: 3,
      handoffs_so_far: 2,
      handoff_limit: 5,
      sessions: [
        { session: 1, began_at: at(0), ended_at: at(2) },
        { session: 2, began_at: at(2), ended_at: at(3) },
        { session: 3, began_at: at(3) },
      ],
      look_back: expect.stringMatching(/Sessions search .* Sessions read .* session_number/u),
    })
  })

  it('names no limit while it is lifted for this work, asked with what was set for it; a limit that cannot be read holds', async () => {
    const changes = [{ kind: 'declaration' }] as never
    const answers = {
      none: async (_: unknown, work: { changes?: unknown }) => work.changes === changes,
      5: async () => {
        throw new Error('the settings cannot be read')
      },
    }
    for (const [limit, lifted] of Object.entries(answers)) {
      const told = await over(openings(7), { lifted }).lineage.read(
        access,
        inSession(7, { changes }),
      )
      expect(String((told as { handoff_limit: unknown }).handoff_limit)).toBe(limit)
    }
  })

  it('lists as many of the latest sessions as the deployment says', async () => {
    const told = { ...TELLING.told, recentSessions: 2 }
    const w = over(openings(7), {}, { ...TELLING, told })
    const { sessions } = (await w.lineage.read(access, inSession(7))) as { sessions: object[] }
    expect(sessions).toMatchObject([{ session: 1 }, { session: 6 }, { session: 7 }])
  })

  it('is of the first and the last eight however many there were, in as few reads', async () => {
    const size = async (last: number) => {
      const w = over(openings(last))
      const told = (await w.lineage.read(access, inSession(last))) as {
        sessions: readonly { session: number; began_at: string | null }[]
      }
      expect(told.sessions.map(({ session }) => session)).toEqual([
        1,
        ...Array.from({ length: 8 }, (_, n) => last - 7 + n),
      ])
      expect(told.sessions.every(({ began_at }) => began_at !== null)).toBe(true)
      expect(told).toMatchObject({ sessions_left_out: last - 9 })
      expect(JSON.stringify(told).length).toBeLessThan(SESSION_BLOCK_BYTES)
      return w.reads()
    }
    expect(await size(12)).toBe(await size(50))
  })

  it('reads the log once for a session, and again when the next one began', async () => {
    const w = over(openings(3))
    await w.lineage.read(access, inSession(2))
    const once = w.reads()
    await w.lineage.read(access, inSession(2))
    expect(w.reads()).toBe(once)
    await w.lineage.read(access, inSession(3))
    expect(w.reads()).toBeGreaterThan(once)
  })

  it('cannot be read while the log cannot: never told as nothing', async () => {
    const w = over(openings(3), { broken: true })
    expect(await w.lineage.read(access, inSession(3))).toBeUndefined()
  })
})

const call = (ordinal: number, more: Partial<BackgroundCallRecord> = {}): BackgroundCallRecord =>
  ({
    consumption: `c-${String(ordinal)}`,
    producer: { kind: 'tool', call: `call-${String(ordinal)}` },
    ordinal,
    startedIn: 1,
    label: { intent: 'build it', tool: 'Shell', command: 'execute', preview: 'pnpm build' },
    source: 'launched',
    ...more,
  }) as BackgroundCallRecord
const moved = (ordinal: number) => ({ kind: 'call.backgrounded', ordinal, at: at(ordinal) })

describe('what a session is told of the calls that still run (C5)', () => {
  it('is nothing while none does, settled ones aside, and no read of the log', async () => {
    const w = over([moved(1)])
    for (const backgroundCalls of [undefined, [], [call(1, { settled: 'input' })]]) {
      const work = inSession(1, { ...(backgroundCalls && { backgroundCalls }) })
      expect(await w.calls.read(access, work)).toBeNull()
    }
    expect(w.reads()).toBe(0)
  })

  it('is each by its short number: what it does, since when, where it was started, whether a stop is on its way', async () => {
    const w = over([moved(1), moved(2)])
    const stop = { initiator: 'user', reason: null, operation: 'op' as never } as const
    const backgroundCalls = [call(1), call(2, { startedIn: 2, stop })]
    const told = await w.calls.read(access, inSession(2, { backgroundCalls }))
    expect(told).toEqual({
      calls: [
        {
          id: 'b1',
          call: 'Shell execute',
          intent: 'build it',
          does: 'pnpm build',
          started_at: at(1),
          started_in_session: 1,
        },
        {
          id: 'b2',
          call: 'Shell execute',
          intent: 'build it',
          does: 'pnpm build',
          started_at: at(2),
          stop: 'asked by user, not ended yet',
        },
      ],
      about: expect.stringContaining('BkgToolCalls'),
    })
  })

  it('is of the last ten, says how many more there are, and stays within the bytes of a block', async () => {
    const wide = '统'.repeat(400)
    const label = { intent: wide, tool: 'DynamicWorkflow', command: 'execute', preview: wide }
    const calls = Array.from({ length: 14 }, (_, n) => call(n + 1, { label }))
    const w = over(calls.map(({ ordinal }) => moved(ordinal)))
    const told = await w.calls.read(access, inSession(2, { backgroundCalls: calls }))
    expect(told).toMatchObject({ more: 4 })
    expect((told as { calls: { id: string }[] }).calls.map(({ id }) => id)).toEqual(
      calls.slice(-10).map(({ ordinal }) => `b${String(ordinal)}`),
    )
    expect(new TextEncoder().encode(JSON.stringify(told)).length).toBeLessThan(SESSION_BLOCK_BYTES)
  })

  it('reads the log when a call is new and not at every step', async () => {
    const w = over([moved(1), moved(2)])
    await w.calls.read(access, inSession(1, { backgroundCalls: [call(1)] }))
    const once = w.reads()
    await w.calls.read(access, inSession(2, { backgroundCalls: [call(1)] }))
    expect(w.reads()).toBe(once)
    await w.calls.read(access, inSession(2, { backgroundCalls: [call(1), call(2)] }))
    expect(w.reads()).toBeGreaterThan(once)
  })

  it('names the calls all the same while the log cannot be read, without the time', async () => {
    const w = over([moved(1)], { broken: true })
    const told = await w.calls.read(access, inSession(1, { backgroundCalls: [call(1)] }))
    expect(told).toMatchObject({ calls: [{ id: 'b1' }] })
    expect(JSON.stringify(told)).not.toContain('started_at')
  })
})
