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

const row = (
  changed: Partial<Extract<SessionDirectoryOperation, { kind: 'directory' }>['row']> = {},
) =>
  ({
    kind: 'directory',
    row: {
      tenant: TENANT,
      session: SESSION,
      created_at: '2026-12-05T00:00:00.000Z',
      last_activity_at: '2026-12-05T00:00:00.000Z',
      lifecycle: 'open',
      title: 'first',
      version: 3,
      seq: 1,
      relation_kind: 'root',
      parent: null,
      origin: null,
      root: SESSION,
      depth: 0,
      attendance: 'attended',
      definition: 'master',
      pinned_at: null,
      background_calls: 0,
      attached: '[]',
      selected_drb: '',
      ...changed,
    },
  }) satisfies SessionDirectoryOperation
const scope = (generation: string): SessionDirectoryOperation => ({
  kind: 'scope',
  row: { tenant: TENANT, scope: 'scope-1', session: SESSION, generation },
})
const quiet = () => new Promise(resolve => setTimeout(resolve, 40))

function world(answer: () => CommitResultV2['kind'] = () => 'committed') {
  const commits: SessionDirectoryOperation[][] = []
  const warned: string[] = []
  const gate = { hold: null as Promise<void> | null }
  const disk = { passes: true, asked: [] as string[], commitsAtAsk: [] as number[] }
  const dropped: string[] = []
  const listed: string[] = []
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
    onDisk: tenant => {
      disk.asked.push(tenant)
      disk.commitsAtAsk.push(commits.length)
      return Promise.resolve(disk.passes)
    },
    dropped: (tenant, session) => dropped.push(`${tenant} ${session}`),
    listed: tenant => listed.push(tenant),
    retryMs: 5,
  })
  return { projector, commits, warned, gate, disk, dropped, listed }
}

// Everything left so far is written by one settle: a second one, and the grace of a timer, add nothing.
async function settledTwice(w: ReturnType<typeof world>): Promise<void> {
  await w.projector.settled(TENANT, SESSION)
  await new Promise(resolve => setTimeout(resolve, 40))
  await w.projector.settled(TENANT, SESSION)
}

const kinds = (ops: readonly SessionDirectoryOperation[]) =>
  ops.map(op => `${op.kind}:${'row' in op && 'reason' in op.row ? op.row.reason : ''}`)

describe('who watches the list of the tenant', () => {
  const project = async (w: ReturnType<typeof world>, ops: SessionDirectoryOperation[]) => {
    w.projector.project({ kind: 'projection', ops })
    await settledTwice(w)
  }

  test('hears once of each write of a row the list shows, after it landed', async () => {
    const w = world()
    await project(w, [row(), pending('inputs')])
    expect(w.listed).toEqual([TENANT])
    await project(w, [row({ background_calls: 1 })])
    await project(w, [row({ background_calls: 1, pinned_at: '2026-12-23T00:00:00.000Z' })])
    expect(w.listed).toHaveLength(3)
  })

  test('hears nothing of what the list does not show, nor of a write that did not land', async () => {
    const w = world()
    await project(w, [pending('inputs')])
    const lost = world(() => 'rejected_before_accept')
    await project(lost, [row()])
    expect([...w.listed, ...lost.listed]).toEqual([])
  })
})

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

  test('shown writes at once what the sessions of the tenant left that a list shows, and nothing of another tenant', async () => {
    const w = world()
    const OTHER = '{"organization":"org_2","account":"acc_2"}'
    w.projector.project({ kind: 'projection', ops: [pending('inputs')] })
    w.projector.project({ kind: 'projection', ops: [pending('run', 'session-2')] })
    w.projector.project({
      kind: 'projection',
      ops: [{ kind: 'pending', row: { tenant: OTHER, reason: 'inputs', session: 'session-3' } }],
    })
    await w.projector.shown(TENANT)
    expect(w.commits.map(kinds).sort()).toEqual([['pending:inputs'], ['pending:run']])
    await w.projector.shown('a tenant with no session here')
    expect(w.commits).toHaveLength(2)
  })

  test('shown waits for a commit on its way, and leaves a row that only moved what every commit moves', async () => {
    const w = world()
    w.projector.project({ kind: 'projection', ops: [row()] })
    await w.projector.shown(TENANT)
    expect(w.commits).toHaveLength(1)
    w.projector.project({
      kind: 'projection',
      ops: [row({ seq: 2, version: 4, last_activity_at: '2026-12-05T00:00:01.000Z' })],
    })
    await w.projector.shown(TENANT)
    expect(w.commits).toHaveLength(1)

    const release = Promise.withResolvers<void>()
    w.gate.hold = release.promise
    w.projector.project({ kind: 'projection', ops: [pending('inputs')] })
    void w.projector.settled(TENANT, SESSION)
    let shown = false
    const waiting = w.projector.shown(TENANT).then(() => (shown = true))
    await quiet()
    expect(shown).toBe(false)
    w.gate.hold = null
    release.resolve()
    await waiting
    expect(w.commits.at(-1)?.map(op => op.kind)).toContain('pending')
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

  test('an operation that says what was last written is not written again', async () => {
    const w = world()
    w.projector.project({ kind: 'projection', ops: [scope('g1'), pending('inputs')] })
    await settledTwice(w)
    w.projector.project({ kind: 'projection', ops: [scope('g1'), pending('inputs')] })
    await settledTwice(w)
    expect(w.commits).toEqual([[scope('g1'), pending('inputs')]])
    w.projector.project({ kind: 'projection', ops: [scope('g2')] })
    await settledTwice(w)
    expect(w.commits).toEqual([[scope('g1'), pending('inputs')], [scope('g2')]])
  })

  test('a directory row that only moved what every commit moves waits for an operation that matters', async () => {
    const w = world()
    w.projector.project({ kind: 'projection', ops: [row()] })
    await quiet()
    expect(w.commits).toEqual([[row()]])
    const moved = row({ seq: 2, version: 4, last_activity_at: '2026-12-05T00:00:01.000Z' })
    const again = row({ seq: 3, version: 5, last_activity_at: '2026-12-05T00:00:02.000Z' })
    w.projector.project({ kind: 'projection', ops: [moved] })
    w.projector.project({ kind: 'projection', ops: [again] })
    await quiet()
    expect(w.commits).toEqual([[row()]])
    w.projector.project({ kind: 'projection', ops: [pending('run')] })
    await quiet()
    expect(w.commits).toEqual([[row()], [again, pending('run')]])
  })

  test('a directory row that changed what the list shows is written without waiting', async () => {
    const w = world()
    w.projector.project({ kind: 'projection', ops: [row()] })
    await quiet()
    w.projector.project({ kind: 'projection', ops: [row({ seq: 2, title: 'second' })] })
    await quiet()
    expect(w.commits).toEqual([[row()], [row({ seq: 2, title: 'second' })]])
  })

  test('settled writes a held directory row, and closing does', async () => {
    const w = world()
    w.projector.project({ kind: 'projection', ops: [row()] })
    await quiet()
    w.projector.project({ kind: 'projection', ops: [row({ seq: 2 })] })
    await w.projector.settled(TENANT, SESSION)
    w.projector.project({ kind: 'projection', ops: [row({ seq: 3 })] })
    await w.projector.close()
    expect(w.commits).toEqual([[row()], [row({ seq: 2 })], [row({ seq: 3 })]])
  })

  test('what every session held back is written when asked, and a session that holds nothing is not written', async () => {
    const w = world()
    w.projector.project({ kind: 'projection', ops: [row()] })
    await quiet()
    w.projector.project({ kind: 'projection', ops: [row({ seq: 2 })] })
    await w.projector.flushHeld()
    await w.projector.flushHeld()
    expect(w.commits).toEqual([[row()], [row({ seq: 2 })]])
  })

  test('a write that was dropped names its session, and one that landed names none', async () => {
    const w = world()
    w.projector.project({ kind: 'projection', ops: [pending('inputs')] })
    await w.projector.settled(TENANT, SESSION)
    expect(w.dropped).toEqual([])
    w.disk.passes = false
    w.projector.project({ kind: 'projection', ops: [pending('run')] })
    await w.projector.settled(TENANT, SESSION)
    expect(w.dropped).toEqual([`${TENANT} ${SESSION}`])
  })

  test('the tenant passes its gate before each commit, and a gate that does not pass writes nothing', async () => {
    const w = world()
    w.projector.project({ kind: 'projection', ops: [pending('inputs')] })
    await w.projector.settled(TENANT, SESSION)
    expect(w.disk.asked).toEqual([TENANT])
    expect(w.disk.commitsAtAsk).toEqual([0])
    w.disk.passes = false
    w.projector.project({ kind: 'projection', ops: [pending('run')] })
    await w.projector.settled(TENANT, SESSION)
    expect(w.commits).toEqual([[pending('inputs')]])
    expect(w.warned).toEqual([
      'session directory: what the session committed is not on disk',
      'session directory: what the session committed is not on disk',
      `session directory: ${SESSION} projection dropped after 2 tries`,
    ])
  })

  test('what did not land is not taken as written: the same operation is written the next time', async () => {
    const answers: CommitResultV2['kind'][] = ['rolled_back', 'committed']
    const w = world(() => answers.shift() ?? 'committed')
    w.projector.project({ kind: 'projection', ops: [pending('inputs')] })
    await w.projector.settled(TENANT, SESSION)
    w.projector.project({ kind: 'projection', ops: [pending('inputs')] })
    await w.projector.settled(TENANT, SESSION)
    expect(w.commits).toEqual([[pending('inputs')]])
  })

  test('an operation returning to an earlier value while an opposite write is in flight is not dropped', async () => {
    const w = world()
    w.projector.project({ kind: 'projection', ops: [unpending('inputs')] })
    await settledTwice(w)
    expect(w.commits.map(kinds)).toEqual([['pending-remove:inputs']])

    const release = Promise.withResolvers<void>()
    w.gate.hold = release.promise
    w.projector.project({ kind: 'projection', ops: [pending('inputs')] })
    const first = w.projector.settled(TENANT, SESSION)
    w.projector.project({ kind: 'projection', ops: [unpending('inputs')] })
    w.gate.hold = null
    release.resolve()
    await first
    await settledTwice(w)
    expect(w.commits.map(kinds)).toEqual([
      ['pending-remove:inputs'],
      ['pending:inputs'],
      ['pending-remove:inputs'],
    ])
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
