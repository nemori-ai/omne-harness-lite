import { describe, expect, it } from 'vitest'
import type { SessionCalls } from '@omne-harness/goal-session'
import { OPENED } from '@omne-harness/session-reading'
import { readJsonText } from '@omne-harness/json-text'
import { sessionCallsOf, type SessionCallPorts } from '../src/session-calls.ts'

type Entry = Readonly<{ id: string; kind: string; payload: unknown }>
type Read = Readonly<{
  principal: unknown
  kinds: readonly string[]
  pageBytes: number
  from: null
  after: string
  cursor: string
  direction: 'forward' | 'backward'
}>
const AT = { tenant: 'tenant-1', session: 'session-1' } as unknown as Parameters<
  SessionCalls['head']
>[0]
const UNAVAILABLE = { kind: 'unavailable' }
const read = (value: unknown) => ({ kind: 'read', value })
const text = (words: string) => ({ message: { blocks: [{ kind: 'text', text: words }] } })
const LIMITS = {
  maxBytes: 65_536,
  maxDepth: 16,
  maxItems: 64,
  maxMembers: 64,
  maxStringLength: 4_096,
  maxNumberLength: 32,
}
/** An entry as the log hands it out: its payload is a tree of JSON text. */
function written({ id, kind, payload }: Entry) {
  const tree = readJsonText(JSON.stringify(payload), LIMITS)
  if (tree.kind !== 'ok') throw new Error(tree.kind)
  return { id, kind, payload: tree.value }
}
const entry = (id: string, kind: string, words = ''): Entry => ({ id, kind, payload: text(words) })

/** The calls over a session whose log holds these entries, `size` of them to a page. */
function calls(
  log: readonly Entry[],
  { size = 2, broken = Infinity, issued = true, up = true } = {},
) {
  const asked: Read[] = []
  const pageOf = (left: readonly Entry[]) => {
    if (asked.length > broken) return { failure: { kind: 'unavailable' } }
    const rest = left.slice(size)
    cursors.set(`c${asked.length}`, rest)
    const next = rest.length === 0 ? null : `c${asked.length}`
    return { ok: { entries: left.slice(0, size).map(written), next, exhausted: next === null } }
  }
  const cursors = new Map<string, readonly Entry[]>()
  const history = {
    async begin(input: Read) {
      asked.push(input)
      expect(['forward', 'backward']).toContain(input.direction)
      const kept = log.filter(({ kind }) => input.kinds.includes(kind))
      return pageOf(input.direction === 'backward' ? kept.toReversed() : kept)
    },
    async since(input: Read) {
      asked.push(input)
      const after = log.slice(log.findIndex(({ id }) => id === input.after) + 1)
      return pageOf(after.filter(({ kind }) => input.kinds.includes(kind)))
    },
    async next(input: Read) {
      asked.push(input)
      return pageOf(cursors.get(input.cursor) ?? [])
    },
  }
  const callers: unknown[] = []
  const ctx = {
    intercept: (_: string, as: unknown) => (
      callers.push(as),
      { get: () => (up ? { history } : undefined) }
    ),
  }
  const issues: unknown[] = []
  const ports = {
    system: 'goals',
    workPrincipals: () => ({
      async forSession(input: unknown) {
        issues.push(input)
        return issued ? { ok: 'the session itself' } : { failure: { kind: 'unavailable' } }
      },
    }),
    host: {
      work: (_: unknown, system: unknown) => `work as ${String(system)}`,
      drivesByDefault: async () => true,
      directoryOf: async (_: unknown, as: unknown, work: unknown) => read({ as, work }),
    },
  } as unknown as SessionCallPorts
  return { of: sessionCallsOf(ctx as never, ports), asked, callers, issues }
}

const USER = 'message.user'
const REMINDER = 'message.system_reminder'
const START = 'run.started'
const started = (run: string): Entry => ({ id: run, kind: START, payload: { run, initial: [] } })
const FAR = Array.from({ length: 20 }, (_, n) => entry(`far-${n}`, REMINDER, 'another line'))

describe('what goals ask of the history of a session', () => {
  it('is read as the session itself, by a reader', async () => {
    const w = calls([entry('e1', USER)])
    expect(await w.of.head(AT)).toEqual(read('e1'))
    expect(w.callers).toEqual([{ caller: 'reader' }])
    expect(w.issues).toEqual([{ actor: 'maintainer', ...AT }])
    expect(w.asked).toMatchObject([{ principal: 'the session itself', ...AT }])
  })

  it('the head is the newest message, not an entry that says nothing', async () => {
    const log = [started('r1'), entry('e1', USER), started('r2'), entry('x', 'model.call')]
    const { of } = calls(log)
    expect(await of.head(AT)).toEqual(read('e1'))
    for (const kind of ['message.assistant', 'message.tool', REMINDER])
      expect(await calls([...log, entry('last', kind)]).of.head(AT)).toEqual(read('last'))
    expect(await calls([]).of.head(AT)).toEqual(read(null))
  })

  it('says how a round failed; what no longer fits is told as handoffs spent once the session was told so', async () => {
    const ended = (run: string, kind: string): Entry => ({
      id: `end-${run}`,
      kind: 'run.terminal',
      payload: { terminal: { run }, end: { failure: { kind } } },
    })
    const limit = { id: 'limit', kind: 'session.handoff-limit-reached', payload: { handoffs: 5 } }
    const of = (log: readonly Entry[], how = {}) => calls(log, how).of.failure({ ...AT, run: 'r1' })
    expect(await of([ended('r1', 'cannot-fit')])).toEqual(read('cannot-fit'))
    expect(await of([limit, ended('r1', 'cannot-fit')])).toEqual(read('handoffs-spent'))
    expect(await of([ended('r1', 'cannot-fit'), limit])).toEqual(read('handoffs-spent'))
    expect(await of([limit, ended('r1', 'model-refused')])).toEqual(read('model-refused'))
    expect(await of([limit])).toEqual(read(null))
    expect(await of([limit, ended('r1', 'cannot-fit')], { broken: 1 })).toEqual(UNAVAILABLE)
  })

  it('goes back page after page to what it looks for, and stops there', async () => {
    const log = [entry('e1', USER, 'do it'), started('r1'), ...FAR.slice(0, 5)]
    const w = calls(log)
    expect(await w.of.opened({ ...AT, run: 'r1' })).toEqual(read({ since: 'e1', text: 'do it' }))
    expect(w.asked.slice(1)).toMatchObject([{ cursor: 'c1' }, { cursor: 'c2' }, { cursor: 'c3' }])
  })

  it('goes back eight pages at most: a beginning further off is told as none', async () => {
    const log = [entry('e1', USER, 'do it'), started('r1'), ...FAR]
    const w = calls(log)
    expect(await w.of.opened({ ...AT, run: 'r1' })).toEqual(read(null))
    expect(w.asked.length).toBeLessThanOrEqual(9)
    const shorter = calls([...log.slice(0, 2), ...FAR.slice(0, 14)])
    expect(await shorter.of.opened({ ...AT, run: 'r1' })).toEqual(
      read({ since: 'e1', text: 'do it' }),
    )
  })

  it('finds the latest reminder that begins with a line', async () => {
    const log = [
      entry('m1', REMINDER, 'goal\nfirst'),
      entry('m2', REMINDER, 'goal\nagain'),
      entry('m3', REMINDER, 'goals\nother'),
      entry('e1', USER, 'goal'),
    ]
    expect(await calls(log).of.reminderWith({ ...AT, line: 'goal' })).toEqual(read('m2'))
    expect(await calls(log).of.reminderWith({ ...AT, line: 'none' })).toEqual(read(null))
  })

  it('pages the results and the calls after an entry, oldest first, up to the last', async () => {
    const log = [
      entry('t0', 'message.tool'),
      entry('a1', 'message.assistant', 'call'),
      entry('t1', 'message.tool', 'one'),
      entry('t2', 'message.tool'),
      entry('h', OPENED),
    ]
    const { of } = calls(log)
    const ids = (page: unknown) =>
      (page as { value: { entries: Entry[] } }).value.entries.map(({ id }) => id)
    const first = await of.resultsAfter({ ...AT, after: 't0', cursor: null })
    expect(first).toEqual(read({ entries: [log[2], log[3]], next: 'c1', segment: 1 }))
    const last = await of.resultsAfter({ ...AT, after: 't0', cursor: 'c1' })
    expect([ids(last), last]).toMatchObject([['h'], read({ next: null })])
    expect(ids(await of.resultsAfter({ ...AT, after: null, cursor: null }))).toEqual(['t0', 't1'])
    expect(ids(await of.callsAfter({ ...AT, after: 't0', cursor: null }))).toEqual(['a1', 't1'])
  })

  it('that cannot be read is unavailable, never empty: no service, no principal, or a page that fails', async () => {
    const log = [entry('e1', USER, 'do it'), started('r1'), ...FAR.slice(0, 5)]
    for (const w of [
      calls(log, { up: false }),
      calls(log, { issued: false }),
      calls(log, { broken: 0 }),
    ])
      for (const answer of [
        w.of.head(AT),
        w.of.begins(AT),
        w.of.opened({ ...AT, run: 'r1' }),
        w.of.resultsAfter({ ...AT, after: null, cursor: null }),
      ])
        expect(await answer).toEqual(UNAVAILABLE)
    expect(await calls(log, { broken: 2 }).of.opened({ ...AT, run: 'r1' })).toEqual(UNAVAILABLE)
  })

  it('asks the host where a session works as the session itself, and hands it the works of a tenant as goals', async () => {
    const work = { creation: {} } as never
    const w = calls([])
    expect(await w.of.where({ ...AT, work })).toEqual(
      read({ as: { principal: 'the session itself', tenant: 'tenant-1' }, work }),
    )
    expect(w.issues).toEqual([{ actor: 'maintainer', ...AT }])
    expect(await calls([], { issued: false }).of.where({ ...AT, work })).toEqual(UNAVAILABLE)
    expect(calls([]).of.work).toBe('work as goals')
    const modes = { creation: { modes: { kind: 'default', source: 's' } }, changes: [] } as never
    expect(await calls([]).of.drives({ ...AT, work: modes })).toEqual(read(true))
  })
})
