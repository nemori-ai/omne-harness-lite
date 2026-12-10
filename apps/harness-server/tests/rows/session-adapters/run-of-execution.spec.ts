import { succeed } from '@omne-harness/operation-result'
import type { WorkSnapshot } from '@omne-harness/session-contract'
import {
  SESSION_EXECUTION_HANDLER,
  SESSION_EXECUTION_SESSION_HANDLER,
} from '@omne-harness/session-storage-sql/participants'
import type {
  DomainRef,
  JsonValue,
  ReadResult,
  SessionDomainLookup,
  SqlStorage,
  TenantDomainLookup,
} from '@omne-harness/sql-contract'
import { describe, expect, test } from 'vitest'
import {
  runOfExecution,
  sessionOfExecution,
  type RunOfExecutionPorts,
} from '../../../src/rows/session-adapters/run-of-execution.ts'
import {
  EXECUTION,
  RUN,
  sessionAccess,
  SESSION,
  TENANT_TEXT,
} from '../agent-model-selection/support.ts'

const DOMAIN: DomainRef = {
  scope: { kind: 'tenant', tenant: TENANT_TEXT },
  transactionDomain: 'tenant/one',
}

const activeRun = (): WorkSnapshot['run'] =>
  ({
    kind: 'active',
    run: RUN,
    execution: { execution: EXECUTION, revision: null, evidence: null, readThrough: '0' },
  }) as unknown as WorkSnapshot['run']

const snapshot = (): WorkSnapshot =>
  ({ session: SESSION, run: activeRun() }) as unknown as WorkSnapshot

function portOf(options: { indexRow: JsonValue; sessionDomains?: boolean }) {
  const asked: string[] = []
  const storage = {
    database: {},
    read: async (request: { handler: string }): Promise<ReadResult> => {
      asked.push(request.handler)
      return { kind: 'read', requestKey: 'k', output: options.indexRow } as ReadResult
    },
  } as unknown as SqlStorage
  const tenantDomainLookup = {
    lookup: async () => ({ kind: 'ready', domain: DOMAIN }),
  } as unknown as TenantDomainLookup
  const sessionDomains = {
    lookup: async () => ({ kind: 'ready', domain: DOMAIN }),
  } as unknown as SessionDomainLookup
  const ports: RunOfExecutionPorts = {
    storage,
    tenantDomainLookup,
    sessionDomains: options.sessionDomains === true ? sessionDomains : undefined,
    readWork: async () => succeed(snapshot()),
  }
  return { ports, asked }
}

const input = {
  tenant: sessionAccess.tenant,
  execution: EXECUTION,
  action: 'read-loop',
  owner: 'agent-loops',
}
const row = { session: SESSION, run: RUN, position: '1' }

describe('the execution index the row reads', () => {
  test('with owner domains the index is the tenant projection, and the record stays with the session', async () => {
    const { ports, asked } = portOf({ indexRow: row, sessionDomains: true })
    const located = await runOfExecution(ports, input)
    expect('ok' in located && located.ok.session).toBe(SESSION)
    expect(asked).toEqual([SESSION_EXECUTION_SESSION_HANDLER])
  })

  test('without owner domains the index is the execution record itself', async () => {
    const { ports, asked } = portOf({ indexRow: row })
    const located = await runOfExecution(ports, input)
    expect('ok' in located && located.ok.run).toBe(RUN)
    expect(asked).toEqual([SESSION_EXECUTION_HANDLER])
  })

  test('an execution the index does not name is unavailable, whichever index was read', async () => {
    for (const sessionDomains of [true, false]) {
      const { ports } = portOf({ indexRow: null, sessionDomains })
      const located = await runOfExecution(ports, input)
      expect('failure' in located && located.failure.kind).toBe('unavailable')
    }
  })

  test('a malformed index row is unavailable, not a guess', async () => {
    const { ports } = portOf({ indexRow: { session: SESSION } as never, sessionDomains: true })
    const located = await runOfExecution(ports, input)
    expect('failure' in located && located.failure.kind).toBe('unavailable')
    expect(TENANT_TEXT).not.toBe('')
  })
})

describe('the session an execution of a tenant belongs to', () => {
  test('is the session of its row in the index', async () => {
    const { ports } = portOf({ indexRow: row, sessionDomains: true })
    expect(await sessionOfExecution(ports, TENANT_TEXT, EXECUTION)).toBe(SESSION)
  })

  test('is none when the index does not name the execution', async () => {
    const { ports } = portOf({ indexRow: null, sessionDomains: true })
    expect(await sessionOfExecution(ports, TENANT_TEXT, EXECUTION)).toBeNull()
  })

  test('cannot be told when the index row is malformed', async () => {
    const { ports } = portOf({ indexRow: { session: SESSION } as never, sessionDomains: true })
    expect(await sessionOfExecution(ports, TENANT_TEXT, EXECUTION)).toBeUndefined()
  })

  test('cannot be told when the row does not see the storage or the tenant domains', async () => {
    const { ports } = portOf({ indexRow: row })
    for (const hidden of [{ storage: undefined }, { tenantDomainLookup: undefined }])
      expect(
        await sessionOfExecution({ ...ports, ...hidden }, TENANT_TEXT, EXECUTION),
      ).toBeUndefined()
  })
})
