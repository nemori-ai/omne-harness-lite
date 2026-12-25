import { describe, expect, it } from 'vitest'
import type { SessionRef } from '@omne-harness/dispatch-contract'
import {
  sourceRequestIdentities,
  type SessionId,
  type SessionLineId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import { DISPATCH_SOURCES } from '../src/index.ts'
import { LEGAL_TENANT, PARENT, PEER, TENANT, work, world } from './world.ts'

const NEXT = 'c'.repeat(64) as SessionRef
const LATER = 'd'.repeat(64) as SessionRef
const LINE = PARENT as string as SessionLineId
const at = (session: SessionRef) => session as unknown as SessionId
const basis = {} as never

const reportIdOf = (session: SessionRef) =>
  sourceRequestIdentities({
    tenant: LEGAL_TENANT,
    source: DISPATCH_SOURCES.report,
    request: 'report/1',
    session: at(session),
  })
const REPORT = {
  to: PARENT,
  input: 'report/1',
  source: 'dispatch.report',
  text: 'done',
  from: { session: PEER, agent: 'helper' },
} as const
const goesOnFrom = (origin: SessionRef): Partial<WorkSnapshot> => ({
  line: LINE,
  relation: { kind: 'handoff', origin: at(origin), chain: [at(PARENT)], basis },
})

/** The parent handed its work to `next`, and `next` to `later`; each passes an input on. */
function handedOn(created = true) {
  const w = world()
  const { script } = w
  script.accepts.set(PARENT, { failure: { kind: 'continued', successor: at(NEXT) } })
  script.accepts.set(NEXT, { failure: { kind: 'continued', successor: at(LATER) } })
  if (!created) script.accepts.set(LATER, { failure: { kind: 'denied', action: 'accept' } })
  const later = { ...goesOnFrom(NEXT), definition: { name: 'writer', adopted: basis } }
  for (const [session, change] of [
    [PARENT, { lifecycle: 'archived', continuedBy: at(NEXT) }],
    [NEXT, { ...goesOnFrom(PARENT), continuedBy: at(LATER) }],
    [LATER, later],
  ] as const)
    if (created || session !== LATER)
      script.works.set(session, { kind: 'read', value: work(session, change) })
  return w
}
const receivers = (w: ReturnType<typeof world>) =>
  (w.made('accept') as { session: string; operation: string; value: { input: string } }[]).map(
    ({ session, operation, value }) => [session, operation, value.input],
  )

describe('an input sent to a session that handed its work on', () => {
  it('starts at the session it is addressed to and goes on along the line, each session under its own identities', async () => {
    const w = handedOn()
    expect(await w.sessions.send(TENANT, REPORT)).toEqual({ kind: 'sent', to: LATER })
    expect(receivers(w)).toEqual(
      [PARENT, NEXT, LATER].map(session => {
        const { accept, input } = reportIdOf(session)
        return [session, accept, input]
      }),
    )
  })

  it('stays with the session that took it before the handoff: no other is asked', async () => {
    const w = handedOn()
    w.script.accepts.delete(PARENT)
    expect(await w.sessions.send(TENANT, REPORT)).toEqual({ kind: 'sent', to: PARENT })
    expect(receivers(w)).toHaveLength(1)
  })

  it('has no known result while the session that goes on is not created: it is sent again later', async () => {
    const w = handedOn(false)
    expect(await w.sessions.send(TENANT, REPORT)).toEqual({ kind: 'unknown' })
  })
})

describe('the session that goes on with the work', () => {
  it('is the row asked for by the session that dispatched: not archived though that one is', async () => {
    const { sessions } = handedOn()
    expect(await sessions.row(TENANT, PARENT)).toMatchObject({
      value: { session: PARENT, line: PARENT, archived: true },
    })
    expect(await sessions.headRow(TENANT, PARENT)).toMatchObject({
      value: { session: LATER, line: PARENT, archived: false, agent: 'writer' },
    })
  })

  it('is the session itself while it hands nothing on, and none for a session the tenant does not have', async () => {
    const { sessions } = world()
    expect(await sessions.headRow(TENANT, PARENT)).toEqual(await sessions.row(TENANT, PARENT))
    expect(await sessions.headRow(TENANT, PEER)).toEqual({ kind: 'read', value: null })
  })

  it('cannot be read before it is created, nor while the line cannot be read', async () => {
    const early = handedOn(false)
    expect(await early.sessions.headRow(TENANT, PARENT)).toEqual({ kind: 'unavailable' })
    early.script.works.set(PARENT, { kind: 'unavailable' })
    expect(await early.sessions.headRow(TENANT, PARENT)).toEqual({ kind: 'unavailable' })
  })

  it('a session an agent handed work to is a line of its own', async () => {
    const { sessions, script } = world()
    const relation = { kind: 'handoff', origin: at(PARENT), basis } as const
    script.works.set(PEER, { kind: 'read', value: work(PEER, { relation }) })
    expect(await sessions.row(TENANT, PEER)).toMatchObject({ value: { line: PEER } })
  })
})

describe('what the sending session is to the receiving one, after a handoff', () => {
  const child = (session: SessionRef, parent: SessionRef) => ({
    relation: { kind: 'child', parent: at(parent), basis } as const,
    tree: { root: at(parent), depth: 1 },
  })
  async function relation(from: SessionRef, to: SessionRef, works: Record<string, object>) {
    const w = handedOn()
    w.script.accepts.clear()
    for (const [session, change] of Object.entries(works))
      w.script.works.set(session, { kind: 'read', value: work(session, change) })
    const input = { to, input: 'm/1', source: 'dispatch.message', text: 'x' } as const
    await w.sessions.send(TENANT, { ...input, from: { session: from, agent: 'helper' } })
    return /What that session is to yours: ([a-z-]+)/u.exec(JSON.stringify(w.made('accept')))?.[1]
  }
  const helper = { [PEER]: child(PEER, PARENT) }
  const second = 'e'.repeat(64) as SessionRef

  it('is what it was to the session the work came from', async () => {
    expect(await relation(LATER, PEER, helper)).toBe('parent')
    expect(await relation(PEER, LATER, helper)).toBe('child')
    expect(await relation(PEER, PARENT, helper)).toBe('child')
    const both = { ...helper, [second]: child(second, LATER) }
    expect(await relation(PEER, second, both)).toBe('sibling')
  })

  it('between two sessions of one line is the handoff itself', async () => {
    expect(await relation(NEXT, LATER, {})).toBe('handed-from')
  })
})
