import { describe, expect, test } from 'vitest'
import type {
  CommitRequestV2,
  DomainRef,
  ReadOptions,
  ReadRequest,
  SessionDomainLookup,
  SqlStorage,
  TenantDomainLookup,
} from '@omne-harness/sql-contract'
import type {
  SessionDirectoryCurrent,
  SessionDirectoryExpected,
  SessionDirectoryOperation,
  SessionExecutionRow,
} from '@omne-harness/session-storage-sql'
import { DRB_UNKNOWN } from '@omne-harness/session-storage-sql'
import { afterRecovery } from '../../../src/rows/session-storage/directory-recovery.ts'
import {
  createDirectoryReconciler,
  reconcileOps,
  viewCatchUp,
  type Behind,
} from '../../../src/rows/session-storage/directory-reconcile.ts'
import { TENANT_A, textOf } from '../storage/fixtures/tree.ts'

const TENANT = 'tenant-a'
const SESSION = 'session-1'
const tenantDomain: DomainRef = {
  scope: { kind: 'tenant', tenant: TENANT },
  transactionDomain: 'dom_tenant',
}
const sessionDomain: DomainRef = {
  scope: { kind: 'tenant', tenant: TENANT },
  transactionDomain: 'dom_session',
}

function expectedOf(overrides: Partial<SessionDirectoryExpected> = {}): SessionDirectoryExpected {
  return {
    kind: 'expected',
    directory: {
      tenant: TENANT,
      session: SESSION,
      created_at: '2026-01-01T00:00:00Z',
      last_activity_at: '2026-01-01T00:00:02Z',
      lifecycle: 'active',
      title: 'First',
      version: 1,
      seq: 7,
      relation_kind: 'main',
      parent: null,
      origin: null,
      root: SESSION,
      depth: 0,
      attendance: 'attended',
      definition: '',
      pinned_at: null,
      background_calls: 0,
      attached: '[]',
      selected_drb: '',
    },
    archive: null,
    pending: [],
    scopes: [],
    ...overrides,
  }
}

function currentOf(overrides: Partial<SessionDirectoryCurrent> = {}): SessionDirectoryCurrent {
  const expected = expectedOf()
  return {
    kind: 'current',
    directory: expected.directory,
    archive: null,
    pending: [],
    scopes: [],
    executions: [],
    ...overrides,
  }
}

describe('reconcile operations', () => {
  test('an equal view asks for nothing', () => {
    expect(reconcileOps(expectedOf(), currentOf(), [])).toEqual([])
  })

  test('a lost directory row is written again', () => {
    expect(reconcileOps(expectedOf(), currentOf({ directory: null }), [])).toEqual([
      { kind: 'directory', row: expectedOf().directory },
    ])
  })

  test('a row that names other workspaces than the session has attached is written again', () => {
    const { directory } = expectedOf()
    const attached = '[{"workspace":"wsp_1","name":"shop"}]'
    expect(
      reconcileOps(expectedOf(), currentOf({ directory: { ...directory, attached } }), []),
    ).toEqual([{ kind: 'directory', row: directory }])
  })

  test('a stale row, pending flags, archives and scopes are each repaired by their own operation', () => {
    const expected = expectedOf({
      archive: { tenant: TENANT, session: SESSION, archived_at: null, archived_by: 'person' },
      pending: ['tool'],
      scopes: [{ scope: 'scope:2', generation: '2' }],
    })
    const current = currentOf({
      directory: { ...expectedOf().directory, seq: 6, title: 'Old' },
      pending: ['model', 'tool'],
      scopes: [{ scope: 'scope:1', generation: '1' }],
    })
    expect(reconcileOps(expected, current, [])).toEqual([
      { kind: 'directory', row: expected.directory },
      { kind: 'archive', row: expected.archive },
      { kind: 'pending-remove', row: { tenant: TENANT, reason: 'model', session: SESSION } },
      {
        kind: 'scope',
        row: { tenant: TENANT, session: SESSION, scope: 'scope:2', generation: '2' },
      },
      {
        kind: 'scope-remove',
        row: { tenant: TENANT, session: SESSION, scope: 'scope:1', generation: '1' },
      },
    ])
  })

  test('a changed generation rewrites the scope', () => {
    const expected = expectedOf({ scopes: [{ scope: 'scope:1', generation: '2' }] })
    const current = currentOf({ scopes: [{ scope: 'scope:1', generation: '1' }] })
    expect(reconcileOps(expected, current, [])).toEqual([
      {
        kind: 'scope',
        row: { tenant: TENANT, session: SESSION, scope: 'scope:1', generation: '2' },
      },
    ])
  })

  test('an execution the tenant view lost is written again', () => {
    const execution = {
      tenant: TENANT,
      execution: 'run-1/execution',
      session: SESSION,
      run: 'run-1',
      position: 12,
    }
    expect(reconcileOps(expectedOf(), currentOf(), [execution])).toEqual([
      { kind: 'execution', row: execution },
    ])
    expect(reconcileOps(expectedOf(), currentOf({ executions: [execution] }), [execution])).toEqual(
      [],
    )
  })

  test('the reason `execution` follows whether an execution record of the session is unsettled, not what the session keeps of itself', () => {
    const marked = currentOf({ pending: ['controls', 'execution'] })
    const told = expectedOf({ pending: ['controls'] })
    const add = { kind: 'pending', row: { tenant: TENANT, reason: 'execution', session: SESSION } }
    const remove = { ...add, kind: 'pending-remove' }
    expect(reconcileOps(told, marked, [], true)).toEqual([])
    expect(reconcileOps(told, marked, [], false)).toEqual([remove])
    expect(reconcileOps(told, currentOf({ pending: ['controls'] }), [], true)).toEqual([add])
    expect(reconcileOps(told, currentOf({ pending: ['controls'] }), [], false)).toEqual([])
  })

  test('when the records cannot be read the reason `execution` is left as the view has it', () => {
    const told = expectedOf({ pending: [] })
    expect(reconcileOps(told, currentOf({ pending: ['execution'] }), [], null)).toEqual([])
    expect(reconcileOps(told, currentOf({ pending: [] }), [], null)).toEqual([])
    expect(reconcileOps(told, currentOf({ pending: ['execution'] }), [])).toEqual([])
  })

  test('an archive the session no longer holds is removed', () => {
    const current = currentOf({
      archive: {
        tenant: TENANT,
        session: SESSION,
        archived_at: '2026-01-01T00:00:03Z',
        archived_by: 'person',
      },
    })
    expect(reconcileOps(expectedOf(), current, [])).toEqual([
      { kind: 'archive-remove', tenant: TENANT, session: SESSION },
    ])
  })
})

type View = {
  directory: SessionDirectoryCurrent['directory']
  archive: SessionDirectoryCurrent['archive']
  pending: Set<string>
  scopes: Map<string, string>
  executions: Map<string, SessionExecutionRow>
}

function apply(view: View, op: SessionDirectoryOperation): void {
  switch (op.kind) {
    case 'directory':
      view.directory = op.row
      return
    case 'directory-remove':
      view.directory = null
      return
    case 'archive':
      view.archive = op.row
      return
    case 'archive-remove':
      view.archive = null
      return
    case 'pending':
      view.pending.add(op.row.reason)
      return
    case 'pending-remove':
      view.pending.delete(op.row.reason)
      return
    case 'scope':
      view.scopes.set(op.row.scope, op.row.generation)
      return
    case 'scope-remove':
      view.scopes.delete(op.row.scope)
      return
    case 'execution':
      view.executions.set(op.row.execution, op.row)
      return
  }
}

function world(
  expected: SessionDirectoryExpected,
  initial: View,
  {
    elsewhere = false,
    leftHere = false,
  }: Readonly<{ elsewhere?: boolean; leftHere?: boolean }> = {},
  indexed: readonly SessionExecutionRow[] = [],
) {
  const view = initial
  const commits: readonly SessionDirectoryOperation[][] = []
  const opened: boolean[] = []
  const left: string[] = []
  const storage = {
    read: async (request: ReadRequest, options?: ReadOptions) => {
      if (request.handler === 'session.directory-scan')
        return { kind: 'read', requestKey: request.requestKey, output: { sessions: [SESSION] } }
      if (request.handler === 'session.directory-expected') {
        opened.push(options?.opensAtRest === true)
        return { kind: 'read', requestKey: request.requestKey, output: expected }
      }
      if (request.handler === 'session.execution-index-scan')
        return { kind: 'read', requestKey: request.requestKey, output: { executions: indexed } }
      return {
        kind: 'read',
        requestKey: request.requestKey,
        output: {
          kind: 'current',
          directory: view.directory,
          archive: view.archive,
          pending: [...view.pending],
          scopes: [...view.scopes].map(([scope, generation]) => ({ scope, generation })),
          executions: [...view.executions.values()],
        },
      }
    },
    commit: async (request: CommitRequestV2) => {
      const facts = request.commands[0]!.facts as unknown as {
        ops: SessionDirectoryOperation[]
      }
      for (const op of facts.ops) apply(view, op)
      ;(commits as SessionDirectoryOperation[][]).push(facts.ops)
      return { kind: 'committed' }
    },
  } as unknown as SqlStorage
  const domains: TenantDomainLookup = {
    lookup: async () => ({ kind: 'ready', domain: tenantDomain }),
  }
  const sessions: SessionDomainLookup = {
    lookup: async () => ({ kind: 'ready', domain: sessionDomain }),
  }
  const reconciler = createDirectoryReconciler({
    storage,
    domains,
    sessions,
    tenants: async () => [TENANT],
    leave: async domain => {
      left.push(domain.transactionDomain)
    },
    heldElsewhere: async () => elsewhere,
    leftHere: async () => leftHere,
    combination: { combinationVersion: 'test/1', manifestDigest: 'digest' },
    warn: message => {
      throw new Error(message)
    },
  })
  return { view, commits, reconciler, opened, left }
}

describe('the periodic sweep', () => {
  test('a session whose row does not say what it selects is opened once for that and let go; every other is left at rest', async () => {
    const expected = expectedOf({
      directory: { ...expectedOf().directory, selected_drb: 'drb_a' },
    })
    const run = world(expected, {
      directory: { ...expected.directory, selected_drb: DRB_UNKNOWN },
      archive: null,
      pending: new Set(),
      scopes: new Map(),
      executions: new Map(),
    })
    await run.reconciler.sweep()
    expect(run.view.directory?.selected_drb).toBe('drb_a')
    await run.reconciler.sweep()
    expect(run.opened).toEqual([true, false])
    expect(run.left).toEqual(['dom_session'])
    run.reconciler.close()
  })

  test('a dropped update is written again and the next sweep has nothing left to do', async () => {
    const expected = expectedOf({
      pending: ['tool'],
      scopes: [{ scope: 'scope:1', generation: '1' }],
    })
    const run = world(expected, {
      directory: null,
      archive: null,
      pending: new Set(),
      scopes: new Map(),
      executions: new Map(),
    })
    await run.reconciler.sweep()
    expect(run.commits).toHaveLength(1)
    expect(run.commits[0]!.map(op => op.kind)).toEqual(['directory', 'pending', 'scope'])
    expect(run.view.directory).toEqual(expected.directory)
    expect([...run.view.pending]).toEqual(['tool'])
    expect([...run.view.scopes]).toEqual([['scope:1', '1']])
    await run.reconciler.sweep()
    expect(run.commits).toHaveLength(1)
    run.reconciler.close()
  })

  test('an up-to-date view is left alone', async () => {
    const expected = expectedOf()
    const run = world(expected, {
      directory: expected.directory,
      archive: null,
      pending: new Set(),
      scopes: new Map(),
      executions: new Map(),
    })
    await run.reconciler.sweep()
    expect(run.commits).toEqual([])
    run.reconciler.close()
  })
})

const NOTHING: View = {
  directory: null,
  archive: null,
  pending: new Set(),
  scopes: new Map(),
  executions: new Map(),
}
const lost = (holding?: Parameters<typeof world>[2]) =>
  world(expectedOf({ pending: ['inputs'] }), { ...NOTHING, pending: new Set() }, holding)

describe('what the last life of a process left', () => {
  const input = { tenant: TENANT_A }

  test('a read of what waits answers after it: an update that life lost is in the answer, and the session is opened to be read', async () => {
    const run = lost({ leftHere: true })
    const waiting = async (): Promise<string[]> => [...run.view.pending]
    expect(await waiting()).toEqual([])
    const read = afterRecovery(run.reconciler.recovered, waiting)
    expect(await read(input)).toEqual(['inputs'])
    expect(run.opened).toEqual([true])
    expect(run.left).toEqual([])
    run.reconciler.close()
  })

  test('is compared once, however many ask', async () => {
    const run = lost({ leftHere: true })
    await Promise.all([run.reconciler.recovered(TENANT), run.reconciler.recovered(TENANT)])
    await run.reconciler.recovered(TENANT)
    expect(run.opened).toEqual([true])
    run.reconciler.close()
  })

  test('a read does not wait for the sessions it did not leave', async () => {
    const run = lost()
    await run.reconciler.recovered(TENANT)
    expect([run.opened, run.commits]).toEqual([[], []])
    run.reconciler.close()
  })

  test('only the tenant that is asked about is waited for', async () => {
    const asked: string[] = []
    const recovered = (tenant: string) => {
      asked.push(tenant)
      return Promise.resolve()
    }
    expect(await afterRecovery(recovered, async () => 'read')(input)).toBe('read')
    expect(asked).toEqual([textOf(TENANT_A)])
  })

  test('a comparison that fails does not hold the read back', async () => {
    const read = afterRecovery(
      () => Promise.reject(new Error('not compared')),
      async () => 'read',
    )
    expect(await read(input)).toBe('read')
  })
})

describe('a session another process holds', () => {
  test('is left to it: the sweep does not read it', async () => {
    const run = lost({ elsewhere: true })
    await run.reconciler.sweep()
    expect([run.opened, run.commits]).toEqual([[], []])
    run.reconciler.close()
  })

  test('is still asked for what a row of an earlier version does not say', async () => {
    const expected = expectedOf({ directory: { ...expectedOf().directory, selected_drb: 'drb_a' } })
    const directory = { ...expected.directory, selected_drb: DRB_UNKNOWN }
    const run = world(expected, { ...NOTHING, directory }, { elsewhere: true })
    await run.reconciler.sweep()
    expect(run.view.directory?.selected_drb).toBe('drb_a')
    run.reconciler.close()
  })
})

describe('one round of catching the view up', () => {
  const round = (answers: (boolean | 'throws')[], behind: Behind) => {
    const order: string[] = []
    const projector = {
      flushHeld: async () => {
        order.push('held')
      },
    }
    const reconciler = {
      session: async (tenant: string, session: string) => {
        order.push(`compare ${tenant} ${session}`)
        const answer = answers.shift() ?? true
        if (answer === 'throws') throw new Error('away')
        return answer
      },
    }
    return { order, done: viewCatchUp(projector, reconciler, behind) }
  }

  test('with no session behind it writes what was held and compares nothing', async () => {
    const run = round([], new Map())
    await run.done
    expect(run.order).toEqual(['held'])
  })

  test('a session whose write was dropped is compared after the held rows, and leaves the list once it lands', async () => {
    const behind: Behind = new Map([['a', [TENANT, SESSION]]])
    const run = round([true], behind)
    await run.done
    expect(run.order).toEqual(['held', `compare ${TENANT} ${SESSION}`])
    expect([...behind]).toEqual([])
  })

  test.each([false, 'throws'] as const)(
    'a comparison that did not land keeps the session for the next round: %s',
    async answer => {
      const behind: Behind = new Map([['a', [TENANT, SESSION]]])
      await round([answer], behind).done
      expect([...behind]).toEqual([['a', [TENANT, SESSION]]])
    },
  )
})
