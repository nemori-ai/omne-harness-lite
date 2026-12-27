import { describe, expect, it } from 'vitest'
import { encodeCompactionTaskRef, decodeCompactionTaskId } from '@omne-harness/agent-contract'
import {
  accountCodec,
  organizationCodec,
  tenant as composeTenant,
} from '@omne-harness/legal-identity'
import type { HistoryEntry } from '@omne-harness/session-contract'
import { sessionUsageScope } from '@omne-harness/usage-adapters'

const org = organizationCodec.parse(`org_${'0'.repeat(26)}`)
const acc = accountCodec.parse(`acc_${'1'.repeat(26)}`)
if (!org.ok || !acc.ok) throw new Error('fixture tenant')
const tenant = composeTenant(org.value, acc.value)
const owners = {
  agent: '@omne-harness/agent',
  compaction: '@omne-harness/context-compaction',
  sessionWork: [
    '@omne-harness/model-tools',
    '@omne-harness/goal-decisions',
    '@omne-harness/browser-decisions',
  ],
}
const SESSION_WORK = owners.sessionWork.map(owner => ({ owner, works: ['s-1'], session: 's-1' }))

/** A payload as the session history hands it out: the typed JSON tree, not plain JSON. */
const tree = (value: unknown): unknown => {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: String(value) }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(tree) }
  return {
    kind: 'object',
    entries: Object.entries(value as object).map(([key, item]) => ({ key, value: tree(item) })),
  }
}
const entry = (kind: string, payload: unknown): HistoryEntry =>
  ({ kind, payload: tree(payload) }) as never
const started = (execution: string) => entry('run.started', { run: 'r', execution })
const compacted = (task: string) =>
  entry('message.compaction', {
    message: {
      derivation: { owner: 'compactor', record: task, revision: '1', digest: `sha256:${task}` },
    },
  })
const taskWork = (task: string) => {
  const id = decodeCompactionTaskId(task)
  if ('failure' in id) throw new Error('fixture task')
  const work = encodeCompactionTaskRef({
    authority: 'compactor',
    tenant,
    task: id.ok,
    requestDigest: `sha256:${task}`,
  })
  if ('failure' in work) throw new Error('fixture work')
  return work.ok
}

/** A history face answering these pages in turn, recording what it was asked. */
function history(pages: readonly unknown[]) {
  const asked: unknown[] = []
  let at = 0
  const answer = (input: unknown) => {
    asked.push(input)
    const page = pages[at]
    at += 1
    return page instanceof Error ? Promise.reject(page) : Promise.resolve(page)
  }
  return { face: { begin: answer, next: answer } as never, asked }
}
const page = (entries: readonly HistoryEntry[], next: string | null) => ({
  ok: { entries, next, exhausted: next === null },
})
const resolve = (face: unknown, maxSessions = 64) =>
  sessionUsageScope(() => face as never, { owners, pageBytes: 4096, maxSessions }).resolve({
    principal: 'reader',
    tenant,
    session: 's-1',
  })

describe('a session as usage consumer scopes (C20)', () => {
  it('gives its executions under the agent, its compactions under the compaction provider, over every page, and its Models calls under the tool', async () => {
    const h = history([
      page([started('exec-1'), compacted('compaction/k1')], 'c-1'),
      page([started('exec-2'), started('exec-1')], null),
    ])
    expect(await resolve(h.face)).toEqual({
      ok: {
        kind: 'found',
        consumers: [
          { owner: owners.agent, works: ['exec-1', 'exec-2'], session: 's-1' },
          { owner: owners.compaction, works: [taskWork('compaction/k1')], session: 's-1' },
          ...SESSION_WORK,
        ],
        current: { owner: owners.agent, works: ['exec-1', 'exec-2'], session: 's-1' },
      },
    })
    expect(h.asked).toEqual([
      {
        principal: 'reader',
        tenant,
        session: 's-1',
        kinds: ['run.started', 'message.compaction', 'session.child-recorded', 'session.opened'],
        from: null,
        direction: 'forward',
        pageBytes: 4096,
      },
      { principal: 'reader', tenant, session: 's-1', cursor: 'c-1' },
    ])
  })

  it('leaves out an empty group and the entries it cannot read', async () => {
    const h = history([
      page(
        [
          started('exec-1'),
          entry('run.started', { execution: '' }),
          compacted('not a task'),
          entry('message.compaction', { message: {} }),
          ...(['owner', 'record', 'digest'] as const).map(missing =>
            entry('message.compaction', {
              message: {
                derivation: Object.fromEntries(
                  Object.entries({
                    owner: 'compactor',
                    record: 'compaction/k2',
                    digest: 'd',
                  }).filter(([key]) => key !== missing),
                ),
              },
            }),
          ),
        ],
        null,
      ),
    ])
    expect(await resolve(h.face)).toEqual({
      ok: {
        kind: 'found',
        consumers: [{ owner: owners.agent, works: ['exec-1'], session: 's-1' }, ...SESSION_WORK],
        current: { owner: owners.agent, works: ['exec-1'], session: 's-1' },
      },
    })
    expect(await resolve(history([page([], null)]).face)).toEqual({
      ok: { kind: 'found', consumers: [...SESSION_WORK], current: null },
    })
  })

  it('has as its current scope the executions since its context last began anew, and none before the first of them', async () => {
    const opened = entry('session.opened', { ordinal: 2 })
    const before = [started('exec-1'), opened, started('exec-2'), opened]
    const agent = (...works: string[]) => ({ owner: owners.agent, works, session: 's-1' })
    expect(await resolve(history([page(before, null)]).face)).toEqual({
      ok: { kind: 'found', consumers: [agent('exec-1', 'exec-2'), ...SESSION_WORK], current: null },
    })
    const since = [page(before, 'c-1'), page([started('exec-3'), started('exec-4')], null)]
    expect(await resolve(history(since).face)).toMatchObject({
      ok: { current: agent('exec-3', 'exec-4') },
    })
  })

  it('stops reading when the history says it is exhausted, or gives no next page', async () => {
    const done = history([{ ok: { entries: [started('exec-1')], next: 'more', exhausted: true } }])
    expect(await resolve(done.face)).toMatchObject({
      ok: { consumers: [{ works: ['exec-1'] }, ...SESSION_WORK] },
    })
    expect(done.asked).toHaveLength(1)
    const ended = history([{ ok: { entries: [started('exec-2')], next: null, exhausted: false } }])
    expect(await resolve(ended.face)).toMatchObject({
      ok: { consumers: [{ works: ['exec-2'] }, ...SESSION_WORK] },
    })
    expect(ended.asked).toHaveLength(1)
  })

  it('answers absent for a session that does not exist or is not this tenant’s, and unavailable otherwise', async () => {
    for (const kind of ['denied', 'invalid'])
      expect(await resolve(history([{ failure: { kind } }]).face), kind).toEqual({
        ok: { kind: 'absent' },
      })
    expect(
      await resolve(
        history([
          page([started('exec-1')], 'c-1'),
          { failure: { kind: 'unavailable', diagnostic: 'closing' } },
        ]).face,
      ),
    ).toEqual({
      failure: {
        kind: 'unavailable',
        diagnostic: 'the session history answered unavailable: closing',
      },
    })
    expect(await resolve(history([new Error('down')]).face)).toEqual({
      failure: { kind: 'unavailable', diagnostic: 'the session history threw' },
    })
    expect(await resolve(undefined)).toEqual({
      failure: { kind: 'unavailable', diagnostic: 'the session history is not here' },
    })
  })
})

/** A history face that answers each session its own pages; a failure in place of pages answers that. */
function histories(of: Readonly<Record<string, readonly HistoryEntry[] | { failure: unknown }>>) {
  const read: string[] = []
  const answer = (input: { session: string }) => {
    read.push(input.session)
    const given = of[input.session]
    if (given === undefined) return Promise.resolve({ failure: { kind: 'invalid' } })
    if (!Array.isArray(given)) return Promise.resolve(given)
    return Promise.resolve(page(given, null))
  }
  return { face: { begin: answer, next: answer } as never, read }
}
const child = (id: string) => entry('session.child-recorded', { child: id })
const own = (session: string, execution: string) => [
  { owner: owners.agent, works: [execution], session },
  ...owners.sessionWork.map(owner => ({ owner, works: [session], session })),
]

// A session spends through the sessions it dispatched too (Agents, DynamicWorkflow): their work is
// its work, so its usage covers them, each consumer named by the session it belongs to.
describe('a session with the sessions it dispatched', () => {
  it('covers every session below it, breadth first, each under its own name', async () => {
    const h = histories({
      's-1': [started('e-1'), child('s-2'), child('s-3')],
      's-2': [started('e-2'), child('s-4')],
      's-3': [started('e-3')],
      's-4': [started('e-4')],
    })
    expect(await resolve(h.face)).toEqual({
      ok: {
        kind: 'found',
        consumers: [
          ...own('s-1', 'e-1'),
          ...own('s-2', 'e-2'),
          ...own('s-3', 'e-3'),
          ...own('s-4', 'e-4'),
        ],
        current: own('s-1', 'e-1')[0],
      },
    })
  })

  it('reads each session once, whatever the records say of who dispatched whom', async () => {
    const h = histories({
      's-1': [started('e-1'), child('s-2'), child('s-2')],
      's-2': [started('e-2'), child('s-1')],
    })
    expect(await resolve(h.face)).toEqual({
      ok: {
        kind: 'found',
        consumers: [...own('s-1', 'e-1'), ...own('s-2', 'e-2')],
        current: own('s-1', 'e-1')[0],
      },
    })
    expect(h.read).toEqual(['s-1', 's-2'])
  })

  it('passes over a dispatched session that is gone, and answers unavailable for one it cannot read now', async () => {
    const gone = histories({ 's-1': [started('e-1'), child('s-2')] })
    expect(await resolve(gone.face)).toEqual({
      ok: { kind: 'found', consumers: own('s-1', 'e-1'), current: own('s-1', 'e-1')[0] },
    })
    const away = histories({
      's-1': [started('e-1'), child('s-2')],
      's-2': { failure: { kind: 'unavailable', diagnostic: 'closing' } },
    })
    expect(await resolve(away.face)).toEqual({
      failure: {
        kind: 'unavailable',
        diagnostic: 'the session history answered unavailable: closing',
      },
    })
  })

  it('answers unavailable for a tree of more sessions than it reads', async () => {
    const h = histories({
      's-1': [child('s-2'), child('s-3')],
      's-2': [],
      's-3': [],
    })
    expect(await resolve(h.face, 2)).toEqual({
      failure: { kind: 'unavailable', diagnostic: 'the session dispatched more than 2 sessions' },
    })
  })
})
