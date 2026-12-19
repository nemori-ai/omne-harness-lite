// @module-tag slow
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import type { ForkPoint, SessionCommand } from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  creation,
  initializationFixtureFacts,
  initializationFixtureGuard,
  operationId,
  sessionId,
} from '@omne-harness/session-contract/testing'
import { childOf, messageText } from './fixtures/forked.ts'
import {
  openRealApp,
  ownerDomainOf,
  TENANT_A,
  textOf,
  type RealApp,
} from './fixtures/real-provider.ts'
import { shapeOf } from './fixtures/view-shape.ts'

// Every session keeps a domain of its own: what a create needs of its parent is read where the
// parent is kept, and what the parent records of its child is a commit in the domain of the parent.

const apps: RealApp[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose()
})

const T = textOf(TENANT_A)
const PREFIX = 450

function onFile<R>(a: RealApp, session: string, use: (db: DatabaseSync) => R): R {
  const db = new DatabaseSync(a.domainFile(ownerDomainOf(session)))
  try {
    return use(db)
  } finally {
    db.close()
  }
}

const count = (a: RealApp, file: string, sql: string, ...bind: string[]): number =>
  onFile(a, file, db => Number((db.prepare(sql).get(...bind) as { n: number }).n))

function seed(a: RealApp, rows: number): string {
  return onFile(a, 'session-1', db => {
    const from = Number(
      (
        db.prepare("SELECT MAX(position) AS p FROM sl_entry WHERE session = 'session-1'").get() as {
          p: number
        }
      ).p,
    )
    const entry = db.prepare(
      "INSERT INTO sl_entry (tenant, session, position, revision, kind, entry, bytes) VALUES (?, 'session-1', ?, 1, 'message.user', x'00', 1)",
    )
    const row = db.prepare(
      "INSERT INTO sl_model_view (tenant, session, epoch, seq, entry, bytes, prefix_digest, message, shape) VALUES (?, 'session-1', 'epoch:0', ?, ?, 60, ?, ?, ?)",
    )
    db.exec('BEGIN')
    for (let index = 1; index <= rows; index += 1) {
      entry.run(T, from + index)
      row.run(
        T,
        index,
        String(from + index),
        `digest-${String(index)}`,
        messageText('user', `row ${String(index)}`),
        shapeOf(messageText('user', `row ${String(index)}`)),
      )
    }
    db.exec('COMMIT')
    return String(from + rows)
  })
}

async function viewOf(a: RealApp, session: string) {
  let after: string | null = null
  let basis = null
  const texts: string[] = []
  let last = ''
  for (;;) {
    const page = await a.port.history.readModelView({
      ...a.access(TENANT_A, session),
      basis,
      after,
      pageBytes: 10_000_000,
    })
    if (!('ok' in page) || page.ok.kind !== 'page') throw new Error(JSON.stringify(page))
    texts.push(...page.ok.rows.map(row => JSON.stringify(row.message)))
    last = page.ok.rows.at(-1)?.prefixDigest ?? last
    basis = page.ok.basis
    after = page.ok.next
    if (after === null) return { texts, last, basis: page.ok.basis }
  }
}

function child(a: RealApp, session: string, parent: string, point: ForkPoint | null) {
  const command: SessionCommand = {
    kind: 'create',
    input: {
      tenant: TENANT_A,
      session: sessionId(session),
      operation: operationId(`create-${session}`),
      creation: creation(childOf(parent, point)),
    },
  }
  const fixture = initializationFixtureFacts(command, null, adoptedInitializationFixture(command))
  const guards = [initializationFixtureGuard(fixture)]
  return a.port.commit({ access: a.access(TENANT_A, session), command, guards })
}

async function childrenOf(a: RealApp, session: string): Promise<readonly string[]> {
  const work = await a.port.readWork(a.access(TENANT_A, session))
  if (!('ok' in work)) throw new Error(JSON.stringify(work))
  return work.ok.children ?? []
}

async function opened(): Promise<RealApp> {
  const a = await openRealApp({ owners: true })
  apps.push(a)
  expect(await a.create(TENANT_A)).toHaveProperty('ok')
  return a
}

it(
  'a child of a parent kept elsewhere: the parent records it in its own domain, once, and nothing of the parent is written beside the child',
  { tags: ['slow'], timeout: 60_000 },
  async () => {
    const a = await opened()
    const created = await child(a, 'child-1', 'session-1', null)
    expect(created).toHaveProperty('ok')
    expect(await childrenOf(a, 'session-1')).toEqual(['child-1'])
    const recorded =
      "SELECT COUNT(*) AS n FROM sl_entry WHERE session = ? AND kind = 'session.child-recorded'"
    expect(count(a, 'session-1', recorded, 'session-1')).toBe(1)
    expect(
      count(a, 'child-1', 'SELECT COUNT(*) AS n FROM sl_journal WHERE session = ?', 'session-1'),
    ).toBe(0)
    expect(
      count(a, 'child-1', 'SELECT COUNT(*) AS n FROM sl_entry WHERE session = ?', 'session-1'),
    ).toBe(0)
    expect(
      count(a, 'session-1', 'SELECT COUNT(*) AS n FROM sl_journal WHERE session = ?', 'child-1'),
    ).toBe(0)

    const again = await child(a, 'child-1', 'session-1', null)
    expect(again).toHaveProperty('ok')
    expect(count(a, 'session-1', recorded, 'session-1')).toBe(1)
    expect(await childrenOf(a, 'session-1')).toEqual(['child-1'])
  },
)

it(
  'a child of a session that is not there is refused, and nothing is created',
  { tags: ['slow'], timeout: 60_000 },
  async () => {
    const a = await opened()
    const refused = await child(a, 'child-1', 'session-9', null)
    expect(refused).toEqual({ failure: { kind: 'denied', action: 'create' } })
    const work = await a.port.readWork(a.access(TENANT_A, 'child-1'))
    expect(work).toHaveProperty('failure')
  },
)

it(
  'a fork of a parent kept elsewhere reads the prefix from rows of its own domain, and forks at one point read the parent once',
  { tags: ['slow'], timeout: 120_000 },
  async () => {
    const a = await opened()
    const tail = seed(a, PREFIX)
    const source = await viewOf(a, 'session-1')
    expect(source.texts).toHaveLength(PREFIX)
    const point = { ...source.basis, position: tail }

    expect(await child(a, 'child-1', 'session-1', point)).toHaveProperty('ok')
    const exportsOf = () => a.reads.filter(name => name === 'session.fork-export').length
    const pages = exportsOf()
    expect(pages).toBe(Math.ceil(PREFIX / 200))
    const forked = await viewOf(a, 'child-1')
    expect(forked.texts).toEqual(source.texts)
    expect(forked.last).toBe(source.last)
    const view = 'SELECT COUNT(*) AS n FROM sl_model_view WHERE session = ?'
    expect(count(a, 'child-1', view, 'session-1')).toBe(PREFIX)
    expect(count(a, 'child-1', view, 'child-1')).toBe(0)
    expect(
      count(a, 'child-1', 'SELECT COUNT(*) AS n FROM sl_entry WHERE session = ?', 'session-1'),
    ).toBe(PREFIX)
    expect(count(a, 'session-1', view, 'child-1')).toBe(0)
    expect(
      count(a, 'session-1', 'SELECT COUNT(*) AS n FROM sl_fork WHERE session = ?', 'child-1'),
    ).toBe(0)

    // Asked again, the create is recalled and writes the prefix no second time.
    const prefixWrites = () => a.prefixCommits()
    const written = prefixWrites()
    expect(written).toBeGreaterThan(0)
    expect(await child(a, 'child-1', 'session-1', point)).toHaveProperty('ok')
    expect(prefixWrites()).toBe(written)

    for (const name of ['child-2', 'child-3', 'child-4'])
      expect(await child(a, name, 'session-1', point)).toHaveProperty('ok')
    expect(exportsOf()).toBe(pages)
    expect(prefixWrites()).toBe(written * 4)
    expect((await viewOf(a, 'child-4')).texts).toEqual(source.texts)
    expect(await childrenOf(a, 'session-1')).toEqual(['child-1', 'child-2', 'child-3', 'child-4'])
  },
)
