import { readAccessRequest, type WorkSnapshot } from '@omne-harness/session-contract'
import {
  evidence,
  guard,
  operationId,
  ordinaryInput,
  sessionId,
} from '@omne-harness/session-contract/testing'
import { tenantEquals } from '@omne-harness/legal-identity'
import type { SqlStorage } from '@omne-harness/sql-contract'
import type { SqlValue } from '@omne-harness/sql-contract/worker'
import { describe, expect, it } from 'vitest'
import { createSessionStorage } from '../src/index.ts'
import { workKey } from '../src/work-cache.ts'
import readWorkVersion from '../src/worker/read-work-version.ts'
import { app, TENANT_A, TENANT_B, textOf, type App } from './fixtures/app.ts'
import { activeRun, agentPublisher, startRun } from './fixtures/real-provider.ts'
import { land } from './fixtures/landing.ts'
import { unpacked } from './fixtures/packed.ts'
import { migratedPort } from './fixtures/sqlite-storage.ts'

type Answer = Awaited<ReturnType<App['port']['readWork']>>

function okOf(answer: Answer): WorkSnapshot {
  if ('failure' in answer) throw new Error(`readWork failed: ${JSON.stringify(answer.failure)}`)
  return answer.ok
}

const WHOLE = 'session.work'
const VERSION = 'session.work-version'

function readsOf(a: App, handler: string, from = 0): number {
  return a.provider.calls
    .slice(from)
    .filter(call => call.kind === 'read' && call.handler === handler).length
}

function otherInstance(a: App) {
  const storage: SqlStorage = {
    database: {},
    registerCombination: input => a.provider.storage.registerCombination(input),
    commit: request => a.provider.storage.commit(request),
    query: identity => a.provider.storage.query(identity),
    read: request => a.provider.storage.read(request),
  }
  return createSessionStorage<string>({ ...a.storageOptions, storage })
}

// A commit of this session whose outcome stayed unknown: from here on the view of the tenant is in doubt, and every read asks the store.
const doubt = (a: App): Promise<void> =>
  land(
    {
      storage: a.provider.storage,
      domain: { scope: { kind: 'tenant', tenant: textOf(TENANT_A) }, transactionDomain: 'dom_0' },
      tenant: textOf(TENANT_A),
      session: 'session-1',
    },
    { kind: 'unknown' },
  )

const accept = (a: App, port: App['port'], name: string) =>
  port.commit({
    access: a.access(TENANT_A),
    command: {
      kind: 'accept',
      input: {
        tenant: TENANT_A,
        session: sessionId('session-1'),
        operation: operationId(`accept-${name}`),
        value: ordinaryInput(name),
      },
    },
    guards: [guard('login', 'login-entry', 'present')],
  })

describe('readWork at one version', () => {
  it('reads the whole snapshot and the version once, however often it is asked', async () => {
    const a = await app()
    await a.create(TENANT_A)
    const from = a.provider.calls.length
    const first = okOf(await a.port.readWork(a.access(TENANT_A)))
    const reads = 10
    for (let read = 1; read < reads; read += 1)
      expect(okOf(await a.port.readWork(a.access(TENANT_A)))).toEqual(first)
    expect([readsOf(a, WHOLE, from), readsOf(a, VERSION, from)]).toEqual([1, 1])
  })

  it('once the view is in doubt: the whole snapshot once and the version on every read', async () => {
    const a = await app()
    await a.create(TENANT_A)
    await doubt(a)
    const from = a.provider.calls.length
    const first = okOf(await a.port.readWork(a.access(TENANT_A)))
    const reads = 10
    for (let read = 1; read < reads; read += 1)
      expect(okOf(await a.port.readWork(a.access(TENANT_A)))).toEqual(first)
    expect([readsOf(a, WHOLE, from), readsOf(a, VERSION, from)]).toEqual([1, reads])
  })

  it('a delegated view of the port reads through the same cache', async () => {
    const a = await app()
    await a.create(TENANT_A)
    okOf(await a.pair.transactions.readWork(a.access(TENANT_A)))
    const from = a.provider.calls.length
    const view = a.pair.delegated.bind({
      request: readAccessRequest(a.access(TENANT_A), 'readWork'),
      evidence: evidence('access/face/readWork'),
    })
    okOf(await view.readWork(a.access(TENANT_A)))
    expect([readsOf(a, WHOLE, from), readsOf(a, VERSION, from)]).toEqual([0, 0])
  })
})

describe('the session binding source does not use the work cache', () => {
  it('after a readWork of the port, a binding read asks neither the version nor the whole snapshot, and it answers bound', async () => {
    const a = await app()
    await a.create(TENANT_A)
    okOf(await a.port.readWork(a.access(TENANT_A)))
    const from = a.provider.calls.length
    const bound = await a.bindings.read({ tenant: TENANT_A, session: 'session-1' as never })
    expect('ok' in bound && bound.ok.kind).toBe('bound')
    expect([readsOf(a, WHOLE, from), readsOf(a, VERSION, from)]).toEqual([0, 0])
  })
})

describe('one cache per database, never across databases', () => {
  const cordisProxy = (target: SqlStorage): SqlStorage =>
    new Proxy(target, {
      get: (inner, prop, receiver) => {
        if (prop === Symbol.for('cordis.original')) return inner
        const value: unknown = Reflect.get(inner, prop, receiver)
        return typeof value === 'function'
          ? (...args: unknown[]) => (value as (...a: unknown[]) => unknown).apply(inner, args)
          : value
      },
    })

  it('two Cordis proxies and a copy of the methods over one database share one cache', async () => {
    const a = await app()
    await a.create(TENANT_A)
    okOf(await a.port.readWork(a.access(TENANT_A)))
    const copy = { ...a.provider.storage }
    const from = a.provider.calls.length
    for (const storage of [cordisProxy(a.provider.storage), cordisProxy(a.provider.storage), copy])
      okOf(
        await createSessionStorage<string>({ ...a.storageOptions, storage }).readWork(
          a.access(TENANT_A),
        ),
      )
    expect([readsOf(a, WHOLE, from), readsOf(a, VERSION, from)]).toEqual([0, 0])
  })

  it('two databases with the same domain, tenant, session and version do not share an answer', async () => {
    const a = await app()
    const b = await app()
    await a.create(TENANT_A)
    await b.create(TENANT_A)
    const own = okOf(await a.port.readWork(a.access(TENANT_A)))
    const row = b.provider.select(
      'dom_0',
      'SELECT snapshot FROM sl_state WHERE tenant = ? AND session = ? LIMIT 1',
      [textOf(TENANT_A), 'session-1'],
    ).rows[0]?.[0] as string
    const changed = JSON.parse(row) as Record<string, unknown>
    changed['idleSince'] = 'only-in-b'
    b.provider.seed('dom_0', 'UPDATE sl_state SET snapshot = ? WHERE tenant = ? AND session = ?', [
      JSON.stringify(changed),
      textOf(TENANT_A),
      'session-1',
    ])
    const other = okOf(await b.port.readWork(b.access(TENANT_A)))
    expect(other.revision).toBe(own.revision)
    expect((other as unknown as Record<string, unknown>)['idleSince']).toBe('only-in-b')
    expect(okOf(await a.port.readWork(a.access(TENANT_A)))).toEqual(own)
  })
})

describe('readWork after a commit', () => {
  it('a commit of this port: the commit folds its batch, and the next read gives the new revision without a whole read', async () => {
    const a = await app()
    await a.create(TENANT_A)
    const before = okOf(await a.port.readWork(a.access(TENANT_A)))
    expect(await a.accept(TENANT_A, 'session-1', 'i-1')).toHaveProperty('ok')
    const from = a.provider.calls.length
    const after = okOf(await a.port.readWork(a.access(TENANT_A)))
    expect(after.revision).not.toBe(before.revision)
    expect(after.pending.length).toBe(before.pending.length + 1)
    expect(readsOf(a, WHOLE, from)).toBe(0)
  })

  it('a reader that does not keep the session asks the holder for its version before answering from its cache', async () => {
    const a = await app()
    await a.create(TENANT_A)
    const storage = Object.assign(
      {
        database: {},
        registerCombination: (input: Parameters<SqlStorage['registerCombination']>[0]) =>
          a.provider.storage.registerCombination(input),
        commit: (request: Parameters<SqlStorage['commit']>[0]) =>
          a.provider.storage.commit(request),
        query: (identity: Parameters<SqlStorage['query']>[0]) => a.provider.storage.query(identity),
        read: (request: Parameters<SqlStorage['read']>[0]) => a.provider.storage.read(request),
      },
      { holding: () => undefined },
    ) as unknown as SqlStorage
    const reader = createSessionStorage<string>({ ...a.storageOptions, storage })
    const before = okOf(await reader.readWork(a.access(TENANT_A)))
    expect(await a.accept(TENANT_A, 'session-1', 'i-1')).toHaveProperty('ok')
    const after = okOf(await reader.readWork(a.access(TENANT_A)))
    expect(after.revision).not.toBe(before.revision)
    expect(after.pending.length).toBe(before.pending.length + 1)
  })

  it('once the view is in doubt, a commit that did not pass the exit of this database is found by the version, and read again', async () => {
    const a = await app()
    await a.create(TENANT_A)
    const before = okOf(await a.port.readWork(a.access(TENANT_A)))
    await doubt(a)
    const other = otherInstance(a)
    expect(await accept(a, other, 'i-1')).toHaveProperty('ok')
    const after = okOf(await a.port.readWork(a.access(TENANT_A)))
    expect(after.revision).not.toBe(before.revision)
    expect(after).toEqual(okOf(await other.readWork(a.access(TENANT_A))))
  })
})

describe('an Agent publication at the same Session tail', () => {
  it('the history index of the next read shows the published row', async () => {
    const a = await app()
    const agent = agentPublisher({
      storage: a.provider.storage,
      combination: { combinationVersion: 'c1', manifestDigest: 'a'.repeat(64) },
      domainOf: () => 'dom_0',
    })
    await a.create(TENANT_A)
    expect(await a.accept(TENANT_A, 'session-1', 'input-1')).toHaveProperty('ok')
    expect(await startRun(a, 'start-run-1')).toHaveProperty('ok')
    const run = activeRun(okOf(await a.port.readWork(a.access(TENANT_A))))
    expect(await a.accept(TENANT_A, 'session-1', 'input-2')).toHaveProperty('ok')
    const members = (work: WorkSnapshot) =>
      work.historyIndex?.inputs.find(item => item.input === 'input-2')?.members ?? []
    const before = okOf(await a.port.readWork(a.access(TENANT_A)))
    expect(members(before)).toEqual([])
    await agent.admit({
      tenant: TENANT_A,
      session: 'session-1',
      execution: run.execution,
      input: 'input-2',
      operation: 'aop-submit-2',
      accepted: evidence('agent/accepted/2'),
      grant: evidence('agent/receipt/2'),
      attachment: 'attachment-1',
      attempt: run.attempt,
    })
    const after = okOf(await a.port.readWork(a.access(TENANT_A)))
    expect(after.revision).toBe(before.revision)
    expect(members(after).map(item => item.attempt)).toEqual([run.attempt])
  })
})

describe('two tenants with the same session name', () => {
  it('each tenant reads its own snapshot, before and after a write of the other', async () => {
    const a = await app()
    await a.create(TENANT_A)
    await a.create(TENANT_B)
    const ownA = okOf(await a.port.readWork(a.access(TENANT_A)))
    const ownB = okOf(await a.port.readWork(a.access(TENANT_B)))
    expect(tenantEquals(ownA.tenant, TENANT_A)).toBe(true)
    expect(tenantEquals(ownB.tenant, TENANT_B)).toBe(true)
    expect(await a.accept(TENANT_B, 'session-1', 'i-1')).toHaveProperty('ok')
    expect(okOf(await a.port.readWork(a.access(TENANT_A)))).toEqual(ownA)
    const againB = okOf(await a.port.readWork(a.access(TENANT_B)))
    expect(tenantEquals(againB.tenant, TENANT_B)).toBe(true)
    expect(againB.pending.length).toBe(ownB.pending.length + 1)
  })

  it('the key names the tenant: one domain, one session name, two tenants, two keys', () => {
    expect(workKey('dom_0', textOf(TENANT_A), 'session-1')).not.toBe(
      workKey('dom_0', textOf(TENANT_B), 'session-1'),
    )
  })
})

describe('reads and commits of one process interleaved', () => {
  it('no answer is older than the commits that ended before it began, nor newer than the store', async () => {
    const a = await app()
    await a.create(TENANT_A)
    let committed: string = okOf(await a.port.readWork(a.access(TENANT_A))).revision
    const checks: Promise<void>[] = []
    for (let step = 0; step < 10; step += 1) {
      const floor = committed
      checks.push(
        a.port.readWork(a.access(TENANT_A)).then(answer => {
          expect(BigInt(okOf(answer).revision)).toBeGreaterThanOrEqual(BigInt(floor))
        }),
      )
      if (step % 3 === 1)
        checks.push(
          a.accept(TENANT_A, 'session-1', `i-${String(step)}`).then(answer => {
            if (!('ok' in answer)) throw new Error('accept failed')
            const revision = String(answer.ok.revision)
            if (BigInt(revision) > BigInt(committed)) committed = revision
          }),
        )
    }
    await Promise.all(checks)
    const last = okOf(await a.port.readWork(a.access(TENANT_A)))
    expect(String(last.revision)).toBe(committed)
  })
})

describe('single-flight: concurrent reads of one version share one whole read', () => {
  it('three concurrent reads read the snapshot whole once and give the same answer', async () => {
    const a = await app()
    await a.create(TENANT_A)
    const from = a.provider.calls.length
    const answers = await Promise.all([1, 2, 3].map(() => a.port.readWork(a.access(TENANT_A))))
    const [first, ...rest] = answers.map(okOf)
    for (const other of rest) expect(other).toBe(first)
    expect([readsOf(a, WHOLE, from), readsOf(a, VERSION, from)]).toEqual([1, 3])
  })

  it('a shared whole read that fails fails every waiter, and the next read reads whole again', async () => {
    const a = await app()
    await a.create(TENANT_A)
    a.provider.failReads(WHOLE)
    const from = a.provider.calls.length
    const answers = await Promise.all([1, 2, 3].map(() => a.port.readWork(a.access(TENANT_A))))
    for (const answer of answers)
      expect('failure' in answer && answer.failure.kind).toBe('unavailable')
    expect(readsOf(a, WHOLE, from)).toBe(1)
    a.provider.failReads(null)
    const again = a.provider.calls.length
    okOf(await a.port.readWork(a.access(TENANT_A)))
    expect(readsOf(a, WHOLE, again)).toBe(1)
  })
})

describe('the bounds of the cache', () => {
  const read = async (a: App, session: string) => {
    const from = a.provider.calls.length
    okOf(await a.port.readWork(a.access(TENANT_A, session)))
    return readsOf(a, WHOLE, from) === 1 ? 'whole' : 'cached'
  }

  it('over the session bound the least recently used session goes, and is read whole again', async () => {
    const a = await app({ workCache: { sessions: 2 } })
    for (const session of ['s-1', 's-2', 's-3']) await a.create(TENANT_A, session)
    expect(await read(a, 's-1')).toBe('whole')
    expect(await read(a, 's-2')).toBe('whole')
    expect(await read(a, 's-1')).toBe('cached')
    expect(await read(a, 's-3')).toBe('whole')
    expect(await read(a, 's-1')).toBe('cached')
    expect(await read(a, 's-2')).toBe('whole')
  })

  it('a session bound of 1: two sessions read in turn are read whole every time', async () => {
    const a = await app({ workCache: { sessions: 1 } })
    for (const session of ['s-1', 's-2']) await a.create(TENANT_A, session)
    for (const session of ['s-1', 's-2', 's-1', 's-2']) expect(await read(a, session)).toBe('whole')
  })

  it('a session bound of 0 keeps nothing', async () => {
    const a = await app({ workCache: { sessions: 0 } })
    await a.create(TENANT_A, 's-1')
    for (let step = 0; step < 3; step += 1) expect(await read(a, 's-1')).toBe('whole')
  })

  it('over the byte bound the least recently used session goes, and is read whole again', async () => {
    const probe = await app()
    await probe.create(TENANT_A, 's-1')
    const head = probe.provider.select(
      'dom_0',
      'SELECT snapshot FROM sl_state WHERE tenant = ? AND session = ? LIMIT 1',
      [textOf(TENANT_A), 's-1'],
    ).rows[0]?.[0]
    if (head === undefined || head === null) throw new Error('the snapshot row is missing')
    const one = probe.provider
      .select('dom_0', 'SELECT value FROM sl_state_item WHERE tenant = ? AND session = ?', [
        textOf(TENANT_A),
        's-1',
      ])
      .rows.reduce((sum, [value]) => sum + unpacked(value).length, String(head).length)
    const a = await app({ workCache: { bytes: Math.floor(Number(one) * 1.5) } })
    for (const session of ['s-1', 's-2']) await a.create(TENANT_A, session)
    expect(await read(a, 's-1')).toBe('whole')
    expect(await read(a, 's-1')).toBe('cached')
    expect(await read(a, 's-2')).toBe('whole')
    expect(await read(a, 's-2')).toBe('cached')
    expect(await read(a, 's-1')).toBe('whole')
  })

  it('a snapshot over the byte bound is not kept', async () => {
    const a = await app({ workCache: { bytes: 1 } })
    await a.create(TENANT_A, 's-1')
    for (let step = 0; step < 3; step += 1) expect(await read(a, 's-1')).toBe('whole')
  })
})

describe('a tail that moved backwards, seen once the view is in doubt', () => {
  it('answers unavailable, drops the entry, and the next read is whole', async () => {
    const a = await app()
    await a.create(TENANT_A)
    expect(await a.accept(TENANT_A, 'session-1', 'i-1')).toHaveProperty('ok')
    okOf(await a.port.readWork(a.access(TENANT_A)))
    await doubt(a)
    a.provider.seed(
      'dom_0',
      'UPDATE sl_journal SET tail = tail - 1 WHERE tenant = ? AND session = ?',
      [textOf(TENANT_A), 'session-1'],
    )
    a.provider.seed(
      'dom_0',
      'UPDATE sl_state SET covered = covered - 1 WHERE tenant = ? AND session = ?',
      [textOf(TENANT_A), 'session-1'],
    )
    const moved = await a.port.readWork(a.access(TENANT_A))
    expect('failure' in moved && moved.failure).toMatchObject({ kind: 'unavailable' })
    expect(JSON.stringify(moved)).toMatch(/backwards/)
    const from = a.provider.calls.length
    okOf(await a.port.readWork(a.access(TENANT_A)))
    expect(readsOf(a, WHOLE, from)).toBe(1)
  })
})

describe('a snapshot row behind the tail, seen once the view is in doubt', () => {
  it('answers unavailable, never the cached snapshot of the earlier tail', async () => {
    const a = await app()
    await a.create(TENANT_A)
    okOf(await a.port.readWork(a.access(TENANT_A)))
    await doubt(a)
    a.provider.seed(
      'dom_0',
      'UPDATE sl_journal SET tail = tail + 1 WHERE tenant = ? AND session = ?',
      [textOf(TENANT_A), 'session-1'],
    )
    const from = a.provider.calls.length
    const behind = await a.port.readWork(a.access(TENANT_A))
    expect('failure' in behind && behind.failure.kind).toBe('unavailable')
    expect(JSON.stringify(behind)).toMatch(/does not cover the tail/)
    expect(readsOf(a, WHOLE, from)).toBe(1)
  })
})

describe('a publication count that moved backwards while the tail moved on, seen once the view is in doubt', () => {
  it('answers unavailable with the backwards diagnostic, and the next read is whole', async () => {
    const a = await app()
    await a.create(TENANT_A)
    const root = (published: bigint) =>
      a.provider.seed(
        'dom_0',
        'INSERT OR REPLACE INTO er_root (tenant, session, published) VALUES (?, ?, ?)',
        [textOf(TENANT_A), 'session-1', published],
      )
    root(3n)
    okOf(await a.port.readWork(a.access(TENANT_A)))
    expect(await a.accept(TENANT_A, 'session-1', 'i-1')).toHaveProperty('ok')
    await doubt(a)
    root(2n)
    const moved = await a.port.readWork(a.access(TENANT_A))
    expect('failure' in moved && moved.failure.kind).toBe('unavailable')
    expect(JSON.stringify(moved)).toMatch(/backwards/)
    const from = a.provider.calls.length
    okOf(await a.port.readWork(a.access(TENANT_A)))
    expect(readsOf(a, WHOLE, from)).toBe(1)
  })
})

describe('the answer of a hit is frozen', () => {
  it('a reader that writes to it throws, and the next reader sees the snapshot unchanged', async () => {
    const a = await app()
    await a.create(TENANT_A)
    const first = okOf(await a.port.readWork(a.access(TENANT_A)))
    const revision = first.revision
    expect(() => {
      ;(first as { revision: string }).revision = 'changed'
    }).toThrow(TypeError)
    expect(() => {
      ;(first.pending as unknown[]).push('changed')
    }).toThrow(TypeError)
    const again = okOf(await a.port.readWork(a.access(TENANT_A)))
    expect(again.revision).toBe(revision)
    expect(again).toEqual(first)
  })
})

describe('the version is not known, once the view is in doubt', () => {
  it('a failed version read: the whole snapshot is read and answered, the cache is not used', async () => {
    const a = await app()
    await a.create(TENANT_A)
    const cached = okOf(await a.port.readWork(a.access(TENANT_A)))
    await doubt(a)
    a.provider.failReads(VERSION)
    const from = a.provider.calls.length
    expect(okOf(await a.port.readWork(a.access(TENANT_A)))).toEqual(cached)
    expect(readsOf(a, WHOLE, from)).toBe(1)
  })

  it('a whole read that fails answers its failure, never the cached snapshot of an older version', async () => {
    const a = await app()
    await a.create(TENANT_A)
    okOf(await a.port.readWork(a.access(TENANT_A)))
    await doubt(a)
    expect(await accept(a, otherInstance(a), 'i-1')).toHaveProperty('ok')
    a.provider.failReads(WHOLE)
    const failed = await a.port.readWork(a.access(TENANT_A))
    expect('failure' in failed && failed.failure.kind).toBe('unavailable')
  })
})

describe('the key reads the position, never the content', () => {
  it('a snapshot row changed without its tail: this cache keeps the old answer, a new instance reads the row', async () => {
    const a = await app()
    await a.create(TENANT_A)
    const cached = okOf(await a.port.readWork(a.access(TENANT_A)))
    const row = a.provider.select(
      'dom_0',
      'SELECT snapshot FROM sl_state WHERE tenant = ? AND session = ? LIMIT 1',
      [textOf(TENANT_A), 'session-1'],
    ).rows[0]?.[0] as string
    const changed = JSON.parse(row) as Record<string, unknown>
    changed['idleSince'] = 'changed-in-place'
    a.provider.seed('dom_0', 'UPDATE sl_state SET snapshot = ? WHERE tenant = ? AND session = ?', [
      JSON.stringify(changed),
      textOf(TENANT_A),
      'session-1',
    ])
    expect(okOf(await a.port.readWork(a.access(TENANT_A)))).toEqual(cached)
    const fresh = okOf(await otherInstance(a).readWork(a.access(TENANT_A)))
    expect((fresh as unknown as Record<string, unknown>)['idleSince']).toBe('changed-in-place')
  })
})

describe('the version read', () => {
  function versionRead(bytes: number) {
    const { port } = migratedPort()
    const tenant = textOf(TENANT_A)
    port.execute(
      'INSERT INTO sl_journal (tenant, session, tail, commit_seq, epoch) VALUES (?, ?, ?, ?, ?)',
      [tenant, 's', 7n, 7n, 'epoch:0'],
    )
    port.execute('INSERT INTO sl_state (tenant, session, snapshot, covered) VALUES (?, ?, ?, ?)', [
      tenant,
      's',
      JSON.stringify({ pad: 'p'.repeat(bytes) }),
      7n,
    ])
    port.execute('INSERT INTO er_root (tenant, session, published) VALUES (?, ?, ?)', [
      tenant,
      's',
      3n,
    ])
    const statements: { sql: string; rows: number; cells: number }[] = []
    const outcome = readWorkVersion.read({ tenant, session: 's' }, {
      execute: (sql: string, params: readonly SqlValue[]) => {
        const result = port.execute(sql, params)
        const cells = result.rows.flat().reduce<number>((n, cell) => n + String(cell).length, 0)
        statements.push({ sql, rows: result.rows.length, cells })
        return result
      },
    } as never)
    return { outcome, statements }
  }

  it('one statement, one row, and its rows and bytes do not grow with the snapshot', () => {
    const small = versionRead(10)
    const large = versionRead(1 << 20)
    expect(small.outcome).toEqual({
      kind: 'read',
      output: { kind: 'version', tail: '7', published: '3' },
    })
    expect(large.outcome).toEqual(small.outcome)
    expect(large.statements).toEqual(small.statements)
    expect(small.statements).toHaveLength(1)
    expect(small.statements[0]?.rows).toBe(1)
    expect(small.statements[0]?.sql).not.toMatch(/sl_state|snapshot|sl_entry/)
  })
})
