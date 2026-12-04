import type { SessionDirectoryOperation } from '@omne-harness/session-storage-sql'
import type {
  CommitRequestV2,
  CommitResultV2,
  DomainRef,
  SqlStorage,
  TenantDomainLookup,
} from '@omne-harness/sql-contract'
import { describe, expect, test } from 'vitest'
import { createDirectoryProjector } from '../../../src/rows/session-storage/directory-projector.ts'

const TENANT = '{"organization":"org_1","account":"acc_1"}'
const SESSION = 'session-1'
const DOMAIN: DomainRef = {
  scope: { kind: 'tenant', tenant: TENANT },
  transactionDomain: 'tenant/one',
}

const pending = (reason: string, session = SESSION): SessionDirectoryOperation => ({
  kind: 'pending',
  row: { tenant: TENANT, reason, session },
})
const unpending = (reason: string): SessionDirectoryOperation => ({
  kind: 'pending-remove',
  row: { tenant: TENANT, reason, session: SESSION },
})

function world(answer: () => CommitResultV2['kind'] = () => 'committed') {
  const commits: SessionDirectoryOperation[][] = []
  const warned: string[] = []
  const gate = { hold: null as Promise<void> | null }
  const storage = {
    commit: async (request: CommitRequestV2) => {
      const facts = request.commands[0]?.facts as unknown as { ops: SessionDirectoryOperation[] }
      if (gate.hold !== null) await gate.hold
      const kind = answer()
      if (kind === 'committed') commits.push(facts.ops)
      return { kind }
    },
  } as unknown as SqlStorage
  const domains: TenantDomainLookup = { lookup: async () => ({ kind: 'ready', domain: DOMAIN }) }
  const projector = createDirectoryProjector({
    storage,
    domains,
    combination: { combinationVersion: 'test/1', manifestDigest: 'digest' },
    warn: message => warned.push(message),
  })
  return { projector, commits, warned, gate }
}

// Everything left so far is written by one settle: a second one, and the grace of a timer, add nothing.
async function settledTwice(w: ReturnType<typeof world>): Promise<void> {
  await w.projector.settled(TENANT, SESSION)
  await new Promise(resolve => setTimeout(resolve, 40))
  await w.projector.settled(TENANT, SESSION)
}

const kinds = (ops: readonly SessionDirectoryOperation[]) =>
  ops.map(op => `${op.kind}:${'row' in op && 'reason' in op.row ? op.row.reason : ''}`)

describe('what the session commits left for the tenant view', () => {
  test('a burst of operations is written in one commit', async () => {
    const w = world()
    w.projector.project({
      kind: 'projection',
      ops: [pending('inputs'), pending('run'), pending('execution')],
    })
    await settledTwice(w)
    expect(w.commits.map(kinds)).toEqual([['pending:inputs', 'pending:run', 'pending:execution']])
  })

  test('operations that name the same row keep only the last', async () => {
    const w = world()
    w.projector.project({ kind: 'projection', ops: [pending('inputs')] })
    w.projector.project({ kind: 'projection', ops: [unpending('inputs'), pending('run')] })
    await settledTwice(w)
    expect(w.commits.map(kinds)).toEqual([['pending-remove:inputs', 'pending:run']])
  })

  test('what arrives while a commit is on its way is written by the next one, and settled waits for both', async () => {
    const w = world()
    const release = Promise.withResolvers<void>()
    w.gate.hold = release.promise
    w.projector.project({ kind: 'projection', ops: [pending('inputs')] })
    const first = w.projector.settled(TENANT, SESSION)
    w.projector.project({ kind: 'projection', ops: [pending('run')] })
    w.gate.hold = null
    release.resolve()
    await first
    await w.projector.settled(TENANT, SESSION)
    expect(w.commits.map(kinds)).toEqual([['pending:inputs'], ['pending:run']])
  })

  test('settled answers at once for a session that left nothing', async () => {
    const w = world()
    await w.projector.settled(TENANT, 'another-session')
    expect(w.commits).toEqual([])
  })

  test('closing writes what is still held', async () => {
    const w = world()
    w.projector.project({ kind: 'projection', ops: [pending('inputs')] })
    await w.projector.close()
    expect(w.commits.map(kinds)).toEqual([['pending:inputs']])
    w.projector.project({ kind: 'projection', ops: [pending('run')] })
    await w.projector.settled(TENANT, SESSION)
    expect(w.commits).toHaveLength(1)
  })

  test('a commit that does not land is said and not written twice', async () => {
    const w = world(() => 'rolled_back')
    w.projector.project({ kind: 'projection', ops: [pending('inputs')] })
    await w.projector.settled(TENANT, SESSION)
    expect(w.commits).toEqual([])
    expect(w.warned).toEqual([
      'session directory: the projection commit did not land (rolled_back)',
    ])
  })
})
