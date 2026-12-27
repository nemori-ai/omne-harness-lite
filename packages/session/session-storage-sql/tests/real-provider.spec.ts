import { createSessionPrincipalBindings } from '../src/index.ts'
import { sessionCommitCommands } from '../src/participants.ts'
// @module-tag slow
import { spawn } from 'node:child_process'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import {
  adoptedInitializationFixture,
  creation,
  evidence,
  initializationFixtureFacts,
  initializationFixtureGuard,
  operationId,
  sessionId,
  sessionEntriesConformance,
  type SessionTransactionsFixture,
} from '@omne-harness/session-contract/testing'
import {
  identityOf,
  openRealApp,
  queryKindOf,
  TENANT_A,
  TENANT_B,
  textOf,
  walSample,
  type RealApp,
  type RealAppOptions,
} from './fixtures/real-provider.ts'

const apps: RealApp[] = []
const roots: string[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose()
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true })
})

async function open(options: RealAppOptions = {}): Promise<RealApp> {
  const app = await openRealApp(options)
  apps.push(app)
  return app
}

const ok = <T>(value: unknown): T => {
  expect(value, JSON.stringify(value)).toHaveProperty('ok')
  return (value as { ok: T }).ok
}
const failureOf = (value: unknown): Record<string, unknown> => {
  expect(value, JSON.stringify(value)).toHaveProperty('failure')
  return (value as { failure: Record<string, unknown> }).failure
}

const ALLOWED = { kind: 'allowed', evidence: evidence('access/create') } as const
const DENIED = { kind: 'denied' } as const
const CREATE_OPERATION = 'sop_create-session-1'

describe('commit through the real write Worker', () => {
  it('isolates identical local operations and atomically limits concurrent inputs in each session', async () => {
    const app = await open({ intakeLimits: { maxPendingInputs: 2, maxInputBytes: 4096 } })
    ok(await app.create(TENANT_A, 'one'))
    ok(await app.create(TENANT_A, 'two'))
    const requests = ['one', 'two'].flatMap(session =>
      ['a', 'b', 'c'].map(name => ({ session, name })),
    )
    const results = await Promise.all(
      requests.map(({ session, name }) => app.accept(TENANT_A, session, name)),
    )
    for (const session of ['one', 'two']) {
      const own = results.filter((_, index) => requests[index]?.session === session)
      expect(own.filter(result => 'ok' in result)).toHaveLength(2)
      expect(own.filter(result => 'failure' in result)).toEqual([
        { failure: { kind: 'limited', resource: 'pending-inputs', limit: 2 } },
      ])
      const state = ok<{ pending: readonly string[] }>(
        await app.port.readWork(app.access(TENANT_A, session)),
      )
      expect(state.pending).toEqual(['a', 'b'])
      expect(
        ok(
          await app.port.queryOperation({
            ...app.access(TENANT_A, session),
            operation: operationId('accept-a'),
          }),
        ),
      ).toMatchObject({ kind: 'committed' })
      expect(ok(await app.accept(TENANT_A, session, 'a'))).toMatchObject({ recovered: true })
      expect(failureOf(await app.accept(TENANT_A, session, 'a', 'changed'))).toMatchObject({
        kind: 'conflict',
      })
    }
  }, 30_000)

  it('reopens the saved route and effort and recalls exactly the original selection', async () => {
    const app = await open()
    ok(await app.create(TENANT_A))
    const select = (store: RealApp, reasoningEffort: 'high' | 'xhigh') => {
      const access = store.access(TENANT_A)
      return store.port.commit({
        access,
        guards: [],
        command: {
          kind: 'change',
          input: {
            tenant: access.tenant,
            session: access.session,
            operation: operationId('select-effort'),
            declaration: {
              kind: 'model',
              name: 'route',
              reasoningEffort,
              basis: evidence('route'),
            },
          },
        },
      })
    }
    ok(await select(app, 'xhigh'))
    const saved = await app.port.readModelSelection(app.access(TENANT_A))
    expect(saved).toMatchObject({ ok: { selection: { name: 'route', reasoningEffort: 'xhigh' } } })
    expect(await app.close()).toHaveProperty('kind', 'closed')
    const reopened = await open({ root: app.root })
    expect(ok(await select(reopened, 'xhigh'))).toMatchObject({ recovered: true })
    expect(failureOf(await select(reopened, 'high'))).toMatchObject({ kind: 'conflict' })
    expect(await reopened.port.readModelSelection(reopened.access(TENANT_A))).toEqual(saved)
  }, 30_000)

  it('a created session is committed, read back through the read Worker and recalled by its original receipt', async () => {
    const app = await open()
    const created = ok<{ receipt: { revision: string } }>(await app.create(TENANT_A))
    expect(created.receipt.revision).toBe('1')
    const work = ok<{ revision: string }>(await app.port.readWork(app.access(TENANT_A)))
    expect(work.revision).toBe('1')
    const accepted = ok<{ revision: string }>(await app.accept(TENANT_A, 'session-1', 'one'))
    expect(accepted.revision).toBe('2')
    const recalled = ok<{ kind: string }>(
      await app.port.queryOperation({
        ...app.access(TENANT_A),
        operation: operationId('create-session-1'),
      }),
    )
    expect(recalled.kind).toBe('committed')
    expect(
      queryKindOf(await app.storage.query(identityOf(TENANT_A, 'dom_0', CREATE_OPERATION))),
    ).toBe('settled')
  })
})

describe('the original-receipt lookup', () => {
  const receipts = (file: string): number => {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 })
    try {
      return (db.prepare('select count(*) as n from _sql_receipt').get() as { n: number }).n
    } finally {
      db.close()
    }
  }

  it('recalls a committed operation and adds no SQL receipt of its own (sql-contract §3.1)', async () => {
    const app = await open()
    ok(await app.create(TENANT_A))
    const file = app.domainFile(app.domainOf(TENANT_A))
    const before = receipts(file)
    for (let round = 0; round < 3; round += 1) {
      const recalled = ok<{ kind: string }>(
        await app.port.queryOperation({
          ...app.access(TENANT_A),
          operation: operationId('create-session-1'),
        }),
      )
      expect(recalled.kind).toBe('committed')
    }
    expect(receipts(file)).toBe(before)
  })
})

describe('the process is killed after the receipt came back', () => {
  it('a new provider on the same files answers settled for the original identity, and the session recalls the original receipt', async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'session-kill-')))
    roots.push(root)
    const child = spawn(
      process.execPath,
      [fileURLToPath(new URL('./fixtures/real-provider-child.ts', import.meta.url)), root],
      { stdio: ['ignore', 'pipe', 'inherit'] },
    )
    const exited = new Promise<void>(resolve => child.once('exit', () => resolve()))
    const line = await new Promise<string>((resolve, reject) => {
      let text = ''
      child.stdout.on('data', (chunk: Buffer) => {
        text += chunk.toString()
        if (text.includes('\n')) resolve(text.trim())
      })
      child.once('exit', () => reject(new Error(`child ended before the receipt: ${text}`)))
    })
    expect(line).toBe('RECEIPT ok')
    child.kill('SIGKILL')
    await exited

    const app = await open({ root })
    expect(
      queryKindOf(await app.storage.query(identityOf(TENANT_A, 'dom_0', CREATE_OPERATION))),
    ).toBe('settled')
    const recalled = ok<{ kind: string }>(
      await app.port.queryOperation({
        ...app.access(TENANT_A),
        operation: operationId('create-session-1'),
      }),
    )
    expect(recalled.kind).toBe('committed')
    expect(ok<{ revision: string }>(await app.port.readWork(app.access(TENANT_A))).revision).toBe(
      '1',
    )
  })
})

describe('the access evidence through the real write Worker', () => {
  it('the migration that adds the evidence table runs, and the evidence of a commit is read back with its record', async () => {
    const app = await open()
    ok(await app.create(TENANT_A))
    const answer = await app.storage.commit({
      identity: identityOf(TENANT_A, app.domainOf(TENANT_A), 'session.lookup'),
      ...app.combination,
      commands: sessionCommitCommands([
        {
          participant: 'session',
          facts: {
            intent: 'query',
            tenant: textOf(TENANT_A),
            session: 'session-1',
            operation: operationId('create-session-1'),
          },
        },
      ]),
    })
    expect(answer.kind).toBe('committed')
    const response = (
      answer as unknown as { responses: { participant: string; reply: { response: unknown } }[] }
    ).responses.find(item => item.participant === 'session')?.reply.response
    expect(response).toMatchObject({
      kind: 'operation',
      evidence: { owner: 'conformance', record: 'access/create', revision: '1' },
    })
  })
})

describe('an identity that was never committed', () => {
  it('is settled with all five proofs in a ready domain, and queryOperation says unknown, not not-committed', async () => {
    const app = await open()
    ok(await app.create(TENANT_A))
    const asked = await app.storage.query(identityOf(TENANT_A, 'dom_0', 'sop_never'))
    expect(queryKindOf(asked)).toBe('settled')
    expect(asked).toMatchObject({
      proofs: {
        writerGenerationExcluded: true,
        oldTransactionTerminated: true,
        databaseRecoveryFinished: true,
        authoritativeReadSucceeded: true,
        operationNotQueued: true,
      },
    })
    const resolved = ok<{ kind: string }>(
      await app.port.queryOperation({ ...app.access(TENANT_A), operation: operationId('never') }),
    )
    expect(resolved.kind).toBe('unknown')
  })

  it('is unknown, not not_committed, when the domain is not one the provider serves', async () => {
    const app = await open()
    const asked = await app.storage.query(identityOf(TENANT_A, 'dom_missing', 'sop_never'))
    expect(queryKindOf(asked)).toBe('unknown')
  })
})

describe('close', () => {
  it('returns every lease, and later calls neither commit nor claim the operation was not committed', async () => {
    const app = await open()
    ok(await app.create(TENANT_A))
    const closed = await app.close()
    expect(closed.kind).toBe('closed')
    const admitted = app.events.filter(event => event.startsWith('admit:')).length
    const released = app.events.filter(event => event.startsWith('release:')).length
    expect(admitted).toBeGreaterThan(0)
    expect(released).toBe(admitted)

    const identity = identityOf(TENANT_A, 'dom_0', 'sop_accept-late')
    expect(queryKindOf(await app.storage.query(identity))).toBe('unknown')
    const late = failureOf(await app.accept(TENANT_A, 'session-1', 'late'))
    expect(['commit-unknown', 'unavailable']).toContain(late['kind'])
  })
})

describe('limits', () => {
  it('a command over maxCommandBytes is refused before it is accepted, and its identity is then settled', async () => {
    const app = await open({ config: { maxCommandBytes: 65536, maxRequestBytes: 131072 } })
    ok(await app.create(TENANT_A))
    const refused = failureOf(await app.accept(TENANT_A, 'session-1', 'big', 'x'.repeat(200_000)))
    expect(refused).toMatchObject({ kind: 'invalid', field: 'storage', reason: 'command_limit' })
    expect(
      queryKindOf(await app.storage.query(identityOf(TENANT_A, 'dom_0', 'sop_accept-big'))),
    ).toBe('settled')
    expect(ok<{ revision: string }>(await app.port.readWork(app.access(TENANT_A))).revision).toBe(
      '1',
    )
  })

  it('a full admission queue refuses the surplus, and refused operations left nothing while accepted ones are committed', async () => {
    const app = await open({
      config: { admissionQueueLimit: 2, admissionPerShare: 2, groupMaxOperations: 2 },
    })
    const names = Array.from({ length: 10 }, (_, index) => `burst-${String(index)}`)
    const results = await Promise.all(names.map(name => app.create(TENANT_A, name)))
    const accepted = results.filter(result => 'ok' in result).length
    expect(accepted).toBeGreaterThan(0)
    expect(accepted).toBeLessThan(names.length)
    for (const [index, result] of results.entries()) {
      const name = names[index] as string
      const kind = queryKindOf(
        await app.storage.query(identityOf(TENANT_A, 'dom_0', `sop_create-${name}`, 1, name)),
      )
      expect(kind).toBe('settled')
      const resolved = await app.port.queryOperation({
        ...app.access(TENANT_A, name),
        operation: operationId(`create-${name}`),
      })
      if ('ok' in result) expect(resolved).toMatchObject({ ok: { kind: 'committed' } })
      else {
        expect(failureOf(result)['diagnostic']).toContain('queue_full')
        expect(resolved).toMatchObject({ failure: { kind: 'denied' } })
      }
    }
  })
})

describe('concurrent sessions in one transaction domain', () => {
  it('counts original operations against physical write transactions; the Session participant is singleton, so nothing merges', async () => {
    const app = await open()
    ok(await app.create(TENANT_A, 'warmup'))
    const file = app.domainFile('dom_0')
    const before = walSample(file)
    const opsBefore = app.opCount()
    const names = Array.from({ length: 8 }, (_, index) => `grouped-${String(index)}`)
    const results = await Promise.all(names.map(name => app.create(TENANT_A, name)))
    for (const result of results) ok(result)
    const after = walSample(file)
    const ops = app.opCount() - opsBefore
    expect(after.generation).toBe(before.generation)
    const physical = after.commits - before.commits
    console.log(
      `group commit count: original operations ${String(ops)}, physical write transactions ${String(physical)}`,
    )
    expect(ops).toBe(names.length)
    expect(physical).toBe(ops)
  })
})

describe('reads through the real read Worker', () => {
  it('history.begin and history.readModelView answer a page, not a read port violation', async () => {
    const app = await open()
    ok(await app.create(TENANT_A))
    ok(await app.accept(TENANT_A, 'session-1', 'one'))
    const page = ok<{ entries: readonly unknown[]; exhausted: boolean }>(
      await app.port.history.begin({
        ...app.access(TENANT_A),
        kinds: [],
        from: null,
        direction: 'forward',
        pageBytes: 1_000_000,
      }),
    )
    expect(page.exhausted).toBe(true)
    expect(page.entries.length).toBeGreaterThan(0)
    ok(
      await app.port.history.readModelView({
        ...app.access(TENANT_A),
        basis: null,
        after: null,
        pageBytes: 1_000_000,
      }),
    )
  })
})

describe('session-contract commitEntries conformance on the real provider', () => {
  const fixtureOf = (app: RealApp): SessionTransactionsFixture<string> => ({
    port: app.port,
    access: app.access(TENANT_A),
    otherAccess: app.access(TENANT_B),
    creation: creation(),
    operation: name => operationId(name),
    initializationGuards: command =>
      Promise.resolve([
        initializationFixtureGuard(
          initializationFixtureFacts(command, null, adoptedInitializationFixture(command)),
        ),
      ]),
    askedAccessChecks: () => app.accessCheck.controls.asked().length,
  })
  for (const test of sessionEntriesConformance<string>())
    it(`${test.clause}: ${test.name}`, async () => {
      await test.run(fixtureOf(await open()))
    })
})

describe('a creation that nobody heard of', () => {
  it('has made its session for whoever reads whose it is after the writes, without asking for access', async () => {
    const app = await open({
      policy: request => (request.operation === 'create' ? ALLOWED : DENIED),
    })
    const { storage, domains, combination } = app
    const commit = storage.commit
    const bindings = createSessionPrincipalBindings({ storage, domains, combination })
    const bound = { settled: 0, unsettled: 0 }
    const never = { tenant: TENANT_A, session: sessionId('never') }
    expect(await bindings.read({ ...never, afterAllWritesSent: true })).toEqual({
      ok: { kind: 'not-bound' },
    })
    for (let index = 0; index < 40; index += 1) {
      const session = `late-${String(index)}`
      storage.commit = request => {
        storage.commit = commit
        void commit(request)
        return Promise.resolve({ kind: 'unknown', identity: request.identity, diagnostic: null })
      }
      failureOf(await app.create(TENANT_A, session))
      const named = { tenant: TENANT_A, session: sessionId(session) }
      const isBound = async (more: object) =>
        ok<{ kind: string }>(await bindings.read({ ...named, ...more })).kind === 'bound'
      if (await isBound({})) bound.unsettled += 1
      if (await isBound({ afterAllWritesSent: true })) bound.settled += 1
    }
    expect(bound.settled).toBe(40)
    expect(bound.unsettled).toBeLessThan(40)
  }, 60_000)

  it('is known to have made its session by whoever asks while it is still being carried out', async () => {
    const app = await open()
    const { storage } = app
    const commit = storage.commit
    const carriedOut: Promise<unknown>[] = []
    const heard: string[] = []
    for (let index = 0; index < 50; index += 1) {
      const session = `late-${String(index)}`
      storage.commit = request => {
        storage.commit = commit
        carriedOut.push(commit(request))
        return Promise.resolve({ kind: 'unknown', identity: request.identity, diagnostic: null })
      }
      const answer = failureOf(await app.create(TENANT_A, session))
      expect(answer).toMatchObject({ kind: 'commit-unknown' })
      const access = app.access(TENANT_A, session)
      const operation = operationId(`create-${session}`)
      heard.push(ok<{ kind: string }>(await app.port.queryOperation({ ...access, operation })).kind)
    }
    expect(await Promise.all(carriedOut)).toMatchObject(heard.map(() => ({ kind: 'committed' })))
    expect(new Set(heard)).toEqual(new Set(['committed']))
  }, 60_000)
})
