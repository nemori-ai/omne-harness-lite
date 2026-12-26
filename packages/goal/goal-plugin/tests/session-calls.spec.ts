import type { Context } from '@deepseek-ai/cordis'
import { readJsonText } from '@omne-harness/json-text'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { SessionId } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import { sessionCallsOf, type SessionCallPorts } from '../src/session-calls.ts'

const legal = tenantCodec.parse(
  JSON.stringify({ organization: `org_${'a'.repeat(26)}`, account: `acc_${'1'.repeat(26)}` }),
)
if (!legal.ok) throw new Error('fixture tenant')
const AT = { tenant: legal.value, session: 'session-1' as SessionId }
const LIMITS = {
  maxBytes: 4096,
  maxDepth: 16,
  maxItems: 64,
  maxMembers: 64,
  maxStringLength: 1024,
  maxNumberLength: 32,
}

const tree = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new Error(JSON.stringify(read))
  return read.value
}
type Row = readonly [kind: string, payload?: object]
const said = (role: string, text: string): Row => [
  `message.${role}`,
  { message: { role, blocks: [{ kind: 'text', text }] } },
]
const answered = (callId: string): Row => [
  'message.tool',
  { message: { role: 'tool', blocks: [{ kind: 'tool_result', callId }] } },
]
const started = (run: string, input: string): Row => ['run.started', { run, initial: [input] }]
const opened = (ordinal: number, after: string): Row => [
  'session.opened',
  { ordinal, after, goesOn: { input: `go-${String(ordinal)}`, loop: { kind: 'none' } } },
]

/** The history Session gives of these entries, two of them a page, with the segment each page begins in. */
function historyOf(rows: readonly Row[]) {
  const log = rows.map(([kind, payload = {}], at) => ({
    id: String(at + 1),
    kind,
    payload: tree(payload),
  }))
  const segmentOf = (id: string) =>
    1 + log.filter(row => row.kind === 'session.opened' && Number(row.id) <= Number(id)).length
  const pages = new Map<string, () => unknown>()
  const page = (wanted: typeof log): unknown => {
    const entries = wanted.slice(0, 2)
    const exhausted = wanted.length <= 2
    const cursor = String(pages.size)
    pages.set(cursor, () => page(wanted.slice(2)))
    const first = entries.map(row => row.id).toSorted((a, b) => Number(a) - Number(b))[0]
    const segment = first === undefined ? 1 : segmentOf(first)
    return {
      ok: {
        entries,
        exhausted,
        next: exhausted ? null : cursor,
        ...(segment === 1 ? {} : { segment }),
      },
    }
  }
  const of = (kinds: readonly string[]) => log.filter(row => kinds.includes(row.kind))
  return {
    begin: async ({ kinds, direction }: { kinds: string[]; direction: string }) =>
      page(direction === 'forward' ? of(kinds) : of(kinds).toReversed()),
    since: async ({ kinds, after }: { kinds: string[]; after: string }) =>
      page(of(kinds).filter(row => Number(row.id) > Number(after))),
    next: async ({ cursor }: { cursor: string }) => pages.get(cursor)?.(),
  }
}

function callsOver(rows: readonly Row[]) {
  const service = { history: historyOf(rows) }
  const ctx = { intercept: () => ({ get: () => service }) } as unknown as Context
  const ports = {
    system: 'goal',
    workPrincipals: () => ({ forSession: async () => ({ ok: 'the session' }) }),
    host: { work: () => ({}) },
  } as unknown as SessionCallPorts
  return sessionCallsOf(ctx, ports)
}

const HANDED_ON: readonly Row[] = [
  ['session.created'],
  said('user', '写进 CHANGELOG'),
  started('run-1', 'in-1'),
  answered('call_1'),
  opened(2, 'run-1'),
  said('system_reminder', 'BATON'),
  said('system_reminder', 'Go on with the work'),
  started('run-2', 'go-2'),
  answered('call_1'),
]

describe('the history of a session, as goals read it', () => {
  it('gives each page with the segment it begins in and the entries segments began with', async () => {
    const calls = callsOver(HANDED_ON)
    const first = await calls.resultsAfter({ ...AT, after: '1', cursor: null })
    if (first.kind !== 'read') throw new Error('not read')
    expect(first.value).toMatchObject({
      segment: 1,
      entries: [{ kind: 'message.tool' }, { kind: 'session.opened', payload: { ordinal: 2 } }],
    })
    const { next: cursor } = first.value
    expect(await calls.resultsAfter({ ...AT, after: '1', cursor })).toMatchObject({
      value: { segment: 2, next: null, entries: [{ kind: 'message.tool' }] },
    })
    expect(await calls.callsAfter({ ...AT, after: null, cursor: null })).toMatchObject({
      value: { segment: 1 },
    })
  })

  it('finds what a round was opened with, however far back, and what the person said', async () => {
    const calls = callsOver(HANDED_ON)
    const asked = { text: '写进 CHANGELOG' }
    expect(await calls.opened({ ...AT, run: 'run-1' })).toEqual({
      kind: 'read',
      value: { since: '2', ...asked },
    })
    expect(await calls.asked(AT)).toEqual({ kind: 'read', value: { at: '2', ...asked } })
    expect(await calls.opened({ ...AT, run: 'run-9' })).toEqual({ kind: 'read', value: null })
  })

  it('tells the first round after a handoff from every other', async () => {
    expect(await callsOver(HANDED_ON).begins(AT)).toEqual({ kind: 'read', value: true })
    const later = [...HANDED_ON, said('user', '再改标题'), started('run-3', 'in-2')]
    expect(await callsOver(later).begins(AT)).toEqual({ kind: 'read', value: false })
    expect(await callsOver(HANDED_ON.slice(0, 3)).begins(AT)).toEqual({
      kind: 'read',
      value: false,
    })
  })
})
