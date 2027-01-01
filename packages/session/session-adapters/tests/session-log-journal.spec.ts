import { describe, expect, it } from 'vitest'
import type { AgentJournal, LoopJournalCommit } from '@omne-harness/agent-contract'
import { decodeInputId } from '@omne-harness/agent-contract'
import {
  assistantMessage,
  evidence,
  memoryOtherAccess,
  operationId,
  ordinaryInput,
} from '@omne-harness/session-contract/testing'
import type { SessionEntriesObservation, WorkSnapshot } from '@omne-harness/session-contract'
import type { CommitRejectReason, RolledBackV2, SqlStorage } from '@omne-harness/sql-contract'
import {
  createSessionLogJournal,
  type JournalPublicationReport,
} from '../src/cordis/agent-journal.ts'
import { executionRecordDiscardFacts } from '@omne-harness/session-storage-sql/participants'
import { ok, operation } from './fixtures/common-journal.ts'
import { sqlScene, type SqlScene, type SqlSceneOptions } from './fixtures/sql-scene.ts'
import { askedOf, commitOf, nextCall, sayWrite, takeLoop } from './fixtures/loop-writes.ts'

const storageRefused = (said: string) =>
  ({ kind: 'invalid', field: 'storage', reason: said, disclosed: said }) as const

const CALL = 'journal-call-1'

async function opened(name: string, options: SqlSceneOptions = {}) {
  const s = await sqlScene(name, options)
  const open = ok(await s.view.loopJournal.openLoop(s.openInput))
  return { s, open }
}

async function load(s: SqlScene) {
  return ok(await s.view.loopJournal.loadLoop({ ...s.access, execution: s.execution }))
}

async function take(s: SqlScene, _authority?: unknown) {
  return takeLoop(s)
}

type Commit = LoopJournalCommit<string>

/** Prepares the hand-off of an assistant message alone; answers the append that applies it. */
async function messageRequest(
  s: SqlScene,
  _authority: unknown,
  name = 'message-tail',
  message = assistantMessage('answer'),
): Promise<Commit> {
  return sayWrite(s, name, message, evidence('message-source'), evidence('message-admission'))
}

/** A write that obliges nothing, one revision on. */
async function laterRequest(s: SqlScene, name: string): Promise<Commit> {
  return commitOf(s, name, { append: [askedOf(nextCall(await load(s)), name)] })
}

function refusedBy(s: SqlScene, reason: CommitRejectReason) {
  const storage: SqlStorage = {
    database: s.storage.database,
    registerCombination: input => s.storage.registerCombination(input),
    query: identity => s.storage.query(identity),
    read: (request, options) => s.storage.read(request, options),
    commit: request =>
      Promise.resolve({
        kind: 'rejected_before_accept',
        identity: request.identity,
        reason,
        diagnostic: null,
      } as never),
  }
  return createSessionLogJournal<string>({
    storage,
    tenantDomainLookup: { lookup: () => Promise.resolve({ kind: 'ready', domain: s.domain }) },
    sessionAccessCheck: {
      check: request =>
        Promise.resolve({ kind: 'allowed', evidence: evidence(`access/${request.operation}`) }),
    },
    combination: s.combination,
  }).forSession(s.access)
}

function over(s: SqlScene, storage: Partial<SqlStorage>) {
  return createSessionLogJournal<string>({
    storage: {
      database: {},
      registerCombination: input => s.storage.registerCombination(input),
      query: identity => s.storage.query(identity),
      read: (request, options) => s.storage.read(request, options),
      commit: (request, options) => s.storage.commit(request, options),
      ...storage,
    },
    tenantDomainLookup: { lookup: () => Promise.resolve({ kind: 'ready', domain: s.domain }) },
    sessionAccessCheck: {
      check: request =>
        Promise.resolve({ kind: 'allowed', evidence: evidence(`access/${request.operation}`) }),
    },
    combination: s.combination,
  }).forSession(s.access)
}

function rolledBackBelow(
  s: SqlScene,
  first: number,
  asked: string[],
  commits: 'stored' | 'rolled back' = 'stored',
) {
  const rolled = new Set<string>()
  const generation = (key: string) => Number(key.slice(key.lastIndexOf('#') + 1))
  const receipt = { kind: 'rolled_back', responses: [] }
  return over(s, {
    commit: (request, options) => {
      const key = request.identity.operationKey
      asked.push(key)
      if (generation(key) < first || rolled.has(key))
        return Promise.resolve({ ...receipt, recalled: true } as never)
      if (commits === 'stored') return s.storage.commit(request, options)
      rolled.add(key)
      return Promise.resolve({ ...receipt, recalled: false } as never)
    },
  })
}

function readRefusedBy(s: SqlScene, reason: 'queue_full') {
  return over(s, {
    read: request =>
      Promise.resolve({
        kind: 'unavailable',
        requestKey: request.requestKey,
        reason,
        diagnostic: null,
      } as never),
  })
}

const count = (s: SqlScene, table: string): number =>
  Number(s.controls?.select(`SELECT COUNT(*) AS n FROM ${table}`).rows[0]?.[0] ?? -1)
const work = async (s: SqlScene): Promise<WorkSnapshot> =>
  ok(await s.port.readWork(s.sessionAccess))

describe('the first publication point', () => {
  it('a message commit saves the Agent records and the Session message in one storage commit', async () => {
    const { s, open } = await opened('first-joint')
    await take(s, open.authority)
    const request = await messageRequest(s, open.authority)
    const before = { session: count(s, 'sl_entry'), agent: (await load(s)).revision }
    s.commits.length = 0
    const receipt = ok(await s.view.loopJournal.appendLoop(request))
    expect(s.commits).toEqual([['execution-record', 'session', 'session-ordinary-basis']])
    expect(count(s, 'sl_entry')).toBeGreaterThan(before.session)
    expect((await load(s)).revision).toBe(receipt.revision)
    expect(Number(receipt.revision)).toBe(Number(before.agent) + 1)
  })

  for (const [where, pattern] of [
    ['the Session write', /INSERT INTO sl_operation/],
    ['the Agent records write', /INSERT OR REPLACE INTO er_root/],
  ] as const)
    it(`a failure at ${where} leaves neither side, and the same operation then commits once`, async () => {
      const { s, open } = await opened(`first-fault-${where.length}`)
      await take(s, open.authority)
      const request = await messageRequest(s, open.authority)
      const before = {
        session: count(s, 'sl_entry'),
        agent: (await load(s)).revision,
        published: count(s, 'er_operation'),
      }
      s.controls?.failWrite(pattern)
      const failed = await s.view.loopJournal.appendLoop(request)
      expect(failed).toHaveProperty('failure')
      expect(count(s, 'sl_entry')).toBe(before.session)
      expect(count(s, 'er_operation')).toBe(before.published)
      expect((await load(s)).revision).toBe(before.agent)
      const receipt = ok(await s.view.loopJournal.appendLoop(request))
      expect(Number(receipt.revision)).toBe(Number(before.agent) + 1)
      expect(count(s, 'er_operation')).toBe(before.published + 1)
    })
})

async function bound(s: SqlScene) {
  const snapshot = await work(s)
  if (snapshot.run.kind !== 'active') throw new Error('active Run expected')
  ok(
    await s.port.commit({
      access: s.sessionAccess,
      command: {
        kind: 'bindExternalCall',
        input: {
          tenant: s.access.tenant,
          session: s.access.session,
          operation: operationId('entries-bind'),
          expected: snapshot.revision,
          qualification: evidence('entries/qualified'),
          binding: {
            producer: { kind: 'tool', call: CALL },
            action: 'action',
            consumer: { owner: 'session', work: 'work', position: 'entries-at', purpose: 'action' },
            request: evidence('entries/request'),
            initiatingAttempt: null,
          },
        },
      },
      guards: [],
    }),
  )
  const after = await work(s)
  if (after.run.kind !== 'active') throw new Error('active Run expected')
  const observation: SessionEntriesObservation = {
    tenant: s.access.tenant,
    session: s.access.session,
    run: after.run.run,
    execution: s.execution,
    channel: 'tool-received',
    operation: operationId('entries-1'),
    after: '0',
    through: '1',
    position: '1',
    boundary: {
      execution: s.execution,
      channel: 'tool-received',
      revision: '1',
      executionEvidence: evidence('agent/head'),
      count: '1',
    },
    items: [
      {
        ordinal: '1',
        key: 'key-1',
        fact: evidence('agent/entry/1'),
        interpretation: [
          { kind: 'execution', producer: { kind: 'tool', call: CALL }, source: evidence('t/f') },
        ],
      },
    ],
  }
  return { observation, start: { kind: 'initial' as const } }
}

describe('the later interpretation commit', () => {
  it('is a Session commit alone: its failure keeps the Agent records and the progress, its success moves only the progress', async () => {
    const { s, open } = await opened('interpretation')
    ok(await s.view.loopJournal.appendLoop(await messageRequest(s, open.authority)))
    const input = await bound(s)
    const agent = await load(s)
    const progress = (await work(s)).entriesProgress
    s.commits.length = 0
    s.controls?.failWrite(/INSERT OR REPLACE INTO sl_state/)
    expect(await s.port.commitEntries(input)).toHaveProperty('failure')
    expect(s.commits).toEqual([['session', 'session-ordinary-basis']])
    expect(await load(s)).toEqual(agent)
    expect((await work(s)).entriesProgress).toEqual(progress)
    ok(await s.port.commitEntries(input))
    expect((await work(s)).entriesProgress).not.toEqual(progress)
    expect(await load(s)).toEqual(agent)
  })
})

describe('the Session side reaches the Journal as the commit participant answer and writes nothing', () => {
  it('a submit of an input Session never admitted is denied by the read-only check', async () => {
    const { s } = await opened('submit-check')
    const value = ordinaryInput('never-admitted')
    const before = count(s, 'er_operation')
    const answer = await s.view.journal.submit({
      ...s.access,
      execution: s.execution,
      operation: operation('submit-unknown'),
      value: {
        id: ok(decodeInputId('never-admitted')),
        source: value.origin,
        content: value.message,
        priority: 'ordinary',
      },
      lineage: {
        kind: 'new-input',
        original: (await import('./fixtures/common-journal.ts')).submitAcceptance(
          s.execution,
          operation('submit-unknown'),
          {
            id: ok(decodeInputId('never-admitted')),
            source: value.origin,
            content: value.message,
            priority: 'ordinary',
          },
        ),
      },
    })
    expect(answer).toEqual({ failure: { kind: 'denied', action: 'submit' } })
    expect(count(s, 'er_operation')).toBe(before)
  })

  it('P6: a derived Session participation the access check refuses is denied; nothing is committed', async () => {
    const { s, open } = await opened('p6-denied', {
      decide: request =>
        request.operation === 'recordMessage'
          ? { kind: 'denied' }
          : { kind: 'allowed', evidence: evidence(`access/${request.operation}`) },
    })
    const request = await messageRequest(s, open.authority)
    const before = { commits: s.commits.length, agent: (await load(s)).revision }
    expect(await s.view.loopJournal.appendLoop(request)).toEqual({
      failure: { kind: 'denied', action: 'appendLoop' },
    })
    expect(s.commits.length).toBe(before.commits)
    expect((await load(s)).revision).toBe(before.agent)
  })

  it('P6: an unavailable access check is unavailable, and the same operation can be retried', async () => {
    let refuse = true
    const { s, open } = await opened('p6-unavailable', {
      decide: request =>
        refuse && request.operation === 'recordMessage'
          ? { kind: 'unavailable', diagnostic: 'check down' }
          : { kind: 'allowed', evidence: evidence(`access/${request.operation}`) },
    })
    const request = await messageRequest(s, open.authority)
    expect(await s.view.loopJournal.appendLoop(request)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    refuse = false
    expect(await s.view.loopJournal.appendLoop(request)).toHaveProperty('ok')
  })
})

describe('unknown, tenancy and registration', () => {
  it('a lost reply is commit-unknown; the same operation then answers the original, once', async () => {
    const { s, open } = await opened('lost-reply')
    const request = await messageRequest(s, open.authority)
    const before = (await load(s)).revision
    s.controls?.loseNextReply()
    expect(await s.view.loopJournal.appendLoop(request)).toEqual({
      failure: { kind: 'commit-unknown', operation: request.operation },
    })
    const recalled = ok(await s.view.loopJournal.appendLoop(request))
    expect(Number(recalled.revision)).toBe(Number(before) + 1)
    expect((await load(s)).revision).toBe(recalled.revision)
    const again = ok(await s.fresh().loopJournal.appendLoop(request))
    expect(again).toEqual(recalled)
  })

  it('a storage that refuses before accepting is unavailable and writes nothing: the prepared answer is not given, and the same operation then commits once', async () => {
    const { s, open } = await opened('refused-before-accept')
    const request = await messageRequest(s, open.authority)
    const before = { agent: (await load(s)).revision, published: count(s, 'er_operation') }
    const refusing = refusedBy(s, 'queue_full')
    const answer = await refusing.loopJournal.appendLoop(request)
    expect(answer).toMatchObject({
      failure: {
        kind: 'unavailable',
        owner: 'session-log-journal',
        diagnostic: expect.stringContaining('queue_full'),
      },
    })
    expect(
      ok(await refusing.loopJournal.loadLoop({ ...s.access, execution: s.execution })).revision,
    ).toBe(before.agent)
    expect(count(s, 'er_operation')).toBe(before.published)
    const receipt = ok(await s.view.loopJournal.appendLoop(request))
    expect(Number(receipt.revision)).toBe(Number(before.agent) + 1)
  })

  const stoppedBy = (reply: RolledBackV2['responses'][number]['reply']) => (s: SqlScene) =>
    over(s, {
      commit: () =>
        Promise.resolve({
          kind: 'rolled_back',
          recalled: false,
          responses: [{ participant: 'execution-record', protocol: 'p', reply }],
        } as never),
    })

  it.each([
    'port_violation',
    'fact_violation',
    'participant_threw',
    'invalid_reply',
    'response_limit',
    'sql_error',
  ] as const)(
    'the records participant stopped by %s refuses the same write again: a definite failure that says so',
    async category => {
      const { s, open } = await opened(`stopped-${category}`)
      const request = await messageRequest(s, open.authority)
      const stopped = stoppedBy({ kind: 'failed', category, diagnostic: 'private' })(s)
      const said = `execution-record stopped the commit: ${category}`
      expect(await stopped.loopJournal.appendLoop(request)).toEqual({
        failure: { kind: 'invalid', field: 'storage', reason: said, disclosed: said },
      })
    },
  )

  it('the records participant that does not know the write refuses it for good; one that cannot now is unavailable', async () => {
    const { s, open } = await opened('stopped-otherwise')
    const request = await messageRequest(s, open.authority)
    const unknown = stoppedBy({ kind: 'unsupported', basis: { reason: 'malformed' } })(s)
    expect(await unknown.loopJournal.appendLoop(request)).toHaveProperty('failure.kind', 'invalid')
    const reply = { kind: 'failed', category: 'participant_reported', diagnostic: 'later' } as const
    expect(await stoppedBy(reply)(s).loopJournal.appendLoop(request)).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: expect.stringContaining('later') },
    })
  })

  it.each([
    ['command_limit', storageRefused('command_limit')],
    ['manifest_mismatch', storageRefused('manifest_mismatch')],
    ['domain_quarantined', storageRefused('domain_quarantined')],
    ['combination_unregistered', { kind: 'unsupported' }],
    ['participant_not_in_combination', { kind: 'unsupported' }],
  ] as const)(
    'a storage that refuses for the definite reason %s answers a definite failure and writes nothing',
    async (reason, failure) => {
      const { s, open } = await opened(`refused-definite-${reason}`)
      const request = await messageRequest(s, open.authority)
      const before = { agent: (await load(s)).revision, published: count(s, 'er_operation') }
      expect(await refusedBy(s, reason).loopJournal.appendLoop(request)).toEqual({ failure })
      expect((await load(s)).revision).toBe(before.agent)
      expect(count(s, 'er_operation')).toBe(before.published)
    },
  )

  it.each(['closing', 'domain_unavailable'] as const)(
    'a storage that refuses for the temporary reason %s is unavailable and names the reason',
    async reason => {
      const { s, open } = await opened(`refused-temporary-${reason}`)
      const request = await messageRequest(s, open.authority)
      expect(await refusedBy(s, reason).loopJournal.appendLoop(request)).toMatchObject({
        failure: { kind: 'unavailable', diagnostic: expect.stringContaining(reason) },
      })
    },
  )

  it('a write finds the first unused generation however many earlier ones were rolled back', async () => {
    const { s, open } = await opened('generations-unbounded')
    const request = await messageRequest(s, open.authority)
    const before = (await load(s)).revision
    const asked: string[] = []
    const journal = rolledBackBelow(s, 12, asked)
    const receipt = ok(await journal.loopJournal.appendLoop(request))
    expect(Number(receipt.revision)).toBe(Number(before) + 1)
    expect(asked.at(-1)).toMatch(/#12$/)
  })

  it('the provider remembers the largest generation it has seen and starts the next write of the operation there', async () => {
    const { s, open } = await opened('generations-remembered')
    const request = await messageRequest(s, open.authority)
    const asked: string[] = []
    const journal = rolledBackBelow(s, 10, asked, 'rolled back')
    expect(await journal.loopJournal.appendLoop(request)).toMatchObject({ failure: {} })
    const first = asked.length
    expect(await journal.loopJournal.appendLoop(request)).toMatchObject({ failure: {} })
    expect(asked.length - first).toBe(2)
    expect(asked.slice(first)).toEqual([
      expect.stringMatching(/#10$/),
      expect.stringMatching(/#11$/),
    ])
  })

  it('a commit the storage refuses before acceptance for a temporary reason holds nothing, and the same operation then commits', async () => {
    const { s, open } = await opened('pre-accept-refused')
    const request = await messageRequest(s, open.authority)
    const before = (await load(s)).revision
    let refused = 0
    const journal = over(s, {
      commit: (input, options) => {
        if (refused === 0) {
          refused += 1
          return Promise.resolve({
            kind: 'rejected_before_accept',
            identity: input.identity,
            reason: 'domain_unavailable',
            diagnostic: null,
          } as never)
        }
        return s.storage.commit(input, options)
      },
    })
    expect(await journal.loopJournal.appendLoop(request)).toMatchObject({
      failure: { kind: 'unavailable', diagnostic: expect.stringContaining('domain_unavailable') },
    })
    expect(
      ok(
        await journal.journal.query({
          ...s.access,
          execution: s.execution,
          operation: request.operation,
        }),
      ).kind,
    ).not.toBe('excluded')
    const receipt = ok(await journal.loopJournal.appendLoop(request))
    expect(Number(receipt.revision)).toBe(Number(before) + 1)
  })

  it('a read the storage refuses keeps the storage reason in the diagnostic', async () => {
    const { s } = await opened('read-refused')
    const journal = readRefusedBy(s, 'queue_full')
    expect(
      await journal.loopJournal.loadLoop({ ...s.access, execution: s.execution }),
    ).toMatchObject({
      failure: {
        kind: 'unavailable',
        owner: 'session-log-journal',
        diagnostic: expect.stringContaining(
          'the common root of the session is not readable: queue_full',
        ),
      },
    })
  })

  it('a write without an Agent operation whose outcome is unknown is unavailable: no operation identity is made up', async () => {
    const { s } = await opened('preserve-unknown')
    const preserve = {
      ...s.access,
      execution: s.execution,
      identity: 'material-1',
      consumer: { owner: 'session', work: 'work', position: 'at', purpose: 'action' },
      value: {
        kind: 'facts' as const,
        schema: { owner: 'suite', name: 'payload', revision: '1', digest: 'fixture' },
        value: { kind: 'string' as const, value: 'kept' },
      },
    }
    const before = count(s, 'er_operation')
    s.controls?.dropNext()
    const answer = await s.view.materials.preserve(preserve)
    expect(answer).toMatchObject({ failure: { kind: 'unavailable', owner: 'session-log-journal' } })
    expect(JSON.stringify(answer)).not.toContain('commit-unknown')
    expect(count(s, 'er_operation')).toBe(before)
    const source = ok(await s.view.materials.preserve(preserve))
    expect(ok(await s.view.materials.read({ ...s.access, source }))).toMatchObject({
      kind: 'facts',
    })
    expect(count(s, 'er_operation')).toBe(before + 1)
  })

  it('a write the storage never ran is excluded; it stays excluded in the durable records after another write, and its retry commits once', async () => {
    const { s, open } = await opened('dropped-write')
    const dropped = await messageRequest(s, open.authority, 'message-dropped')
    const published = count(s, 'er_operation')
    const query = (journal: AgentJournal<string>, name: string) =>
      journal.query({ ...s.access, execution: s.execution, operation: operation(name) })
    s.controls?.dropNext()
    expect(await s.view.loopJournal.appendLoop(dropped)).toEqual({
      failure: { kind: 'commit-unknown', operation: dropped.operation },
    })
    const excluded = ok(await query(s.view.journal, 'message-dropped'))
    expect(excluded).toMatchObject({ kind: 'excluded', evidence: { record: expect.any(String) } })
    expect(count(s, 'er_operation')).toBe(published)
    expect(ok(await query(s.view.journal, 'never-sent'))).toEqual({ kind: 'unknown' })

    const next = await laterRequest(s, 'message-next')
    ok(await s.view.loopJournal.appendLoop(next))
    expect(ok(await query(s.fresh().journal, 'message-dropped'))).toEqual(excluded)

    const loaded = await load(s)
    // The retry is made on the head the other write moved: its call is the next one there.
    const [asked] = dropped.append
    if (asked?.kind !== 'asked') throw new Error('the message asks a call')
    const again = { ...asked, call: nextCall(loaded) }
    const retry = ok(
      await s.view.loopJournal.appendLoop({
        ...dropped,
        expected: loaded.revision,
        append: [again],
      }),
    )
    expect(ok(await query(s.fresh().journal, 'message-dropped'))).toEqual({
      kind: 'committed',
      receipt: retry,
    })
  })

  it('a write whose outcome is still undecided is unknown to a query, and is decided when the storage decides', async () => {
    const { s, open } = await opened('undecided-write')
    const request = await messageRequest(s, open.authority, 'message-held')
    const published = count(s, 'er_operation')
    let decided = false
    let sent = false
    const unknownUntilDecided: SqlStorage = {
      database: s.storage.database,
      registerCombination: input => s.storage.registerCombination(input),
      read: (read, options) => s.storage.read(read, options),
      commit: input => {
        sent = true
        return Promise.resolve({
          kind: 'unknown',
          identity: input.identity,
          diagnostic: 'scripted',
        })
      },
      query: identity =>
        decided || !sent
          ? s.storage.query(identity)
          : Promise.resolve({ kind: 'unknown', identity, diagnostic: 'scripted' }),
    }
    const journal = createSessionLogJournal<string>({
      storage: unknownUntilDecided,
      tenantDomainLookup: { lookup: () => Promise.resolve({ kind: 'ready', domain: s.domain }) },
      sessionAccessCheck: {
        check: check =>
          Promise.resolve({ kind: 'allowed', evidence: evidence(`access/${check.operation}`) }),
      },
      combination: s.combination,
    }).forSession(s.access)
    expect(await journal.loopJournal.appendLoop(request)).toEqual({
      failure: { kind: 'commit-unknown', operation: request.operation },
    })
    const ask = () =>
      journal.journal.query({ ...s.access, execution: s.execution, operation: request.operation })
    expect(ok(await ask())).toEqual({ kind: 'unknown' })
    expect(await journal.loopJournal.appendLoop(request)).toEqual({
      failure: { kind: 'commit-unknown', operation: request.operation },
    })
    expect(count(s, 'er_operation')).toBe(published)
    decided = true
    expect(ok(await ask())).toMatchObject({ kind: 'excluded' })
  })

  it('two providers that race on the same operation give one revision and the same answer', async () => {
    const { s, open } = await opened('race')
    const request = await messageRequest(s, open.authority)
    const published = count(s, 'er_operation')
    const [left, right] = await Promise.all([
      s.fresh().loopJournal.appendLoop(request),
      s.fresh().loopJournal.appendLoop(request),
    ])
    expect(ok(left)).toEqual(ok(right))
    expect(count(s, 'er_operation')).toBe(published + 1)
    const other = await s.fresh().loopJournal.appendLoop({ ...request, append: [] })
    expect(other).toEqual({ failure: { kind: 'conflict', operation: request.operation } })
  })

  it('two providers that keep their copies take turns: each one sees the writes of the other', async () => {
    const { s } = await opened('turns')
    const left = s.fresh().loopJournal
    const right = s.fresh().loopJournal
    const first = ok(await left.appendLoop(await laterRequest(s, 'turn-1')))
    const loaded = ok(await right.loadLoop({ ...s.access, execution: s.execution }))
    expect(loaded.revision).toBe(first.revision)
    const second = ok(await right.appendLoop(await laterRequest(s, 'turn-2')))
    expect(ok(await left.loadLoop({ ...s.access, execution: s.execution })).revision).toBe(
      second.revision,
    )
    expect(Number(second.revision)).toBe(Number(first.revision) + 1)
  })

  it('another tenant is denied on reads and writes, and nothing is committed', async () => {
    const { s, open } = await opened('tenancy')
    const other = memoryOtherAccess('intruder', 'tenancy')
    const request = await messageRequest(s, open.authority)
    const commits = s.commits.length
    expect(await s.view.loopJournal.loadLoop({ ...other, execution: s.execution })).toEqual({
      failure: { kind: 'denied', action: 'loadLoop' },
    })
    expect(await s.view.loopJournal.appendLoop({ ...request, ...other })).toEqual({
      failure: { kind: 'denied', action: 'appendLoop' },
    })
    expect(s.commits.length).toBe(commits)
  })

  it('a tenant without a transaction domain is unavailable; nothing is read, committed or registered', async () => {
    const s = await sqlScene('unregistered', { registered: 'none' })
    const commits = s.commits.length
    expect(await s.view.loopJournal.openLoop(s.openInput)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
    expect(s.commits.length).toBe(commits)
  })
})

function reporting(
  s: SqlScene,
  reports: JournalPublicationReport[],
  sent: number[],
  commit?: SqlStorage['commit'],
) {
  const storage: SqlStorage = {
    database: s.storage.database,
    registerCombination: input => s.storage.registerCombination(input),
    query: identity => s.storage.query(identity),
    read: (request, options) => s.storage.read(request, options),
    commit: (request, options) => {
      for (const command of request.commands)
        if (command.participant === 'execution-record')
          sent.push(Buffer.byteLength(JSON.stringify(command), 'utf8'))
      return commit === undefined ? s.storage.commit(request, options) : commit(request, options)
    },
  }
  return createSessionLogJournal<string>({
    storage,
    tenantDomainLookup: { lookup: () => Promise.resolve({ kind: 'ready', domain: s.domain }) },
    sessionAccessCheck: {
      check: request =>
        Promise.resolve({ kind: 'allowed', evidence: evidence(`access/${request.operation}`) }),
    },
    combination: s.combination,
    report: report => reports.push(report),
  }).forSession(s.access)
}

const refusing =
  (reason: CommitRejectReason, diagnostic: string | null = null): SqlStorage['commit'] =>
  request =>
    Promise.resolve({
      kind: 'rejected_before_accept',
      identity: request.identity,
      reason,
      diagnostic,
    } as never)

function lateLanding(s: SqlScene) {
  const queries: string[] = []
  let next: 'run' | 'late' | 'drop' = 'run'
  let late: (() => Promise<unknown>) | null = null
  const storage: SqlStorage = {
    database: s.storage.database,
    registerCombination: input => s.storage.registerCombination(input),
    read: (request, options) => s.storage.read(request, options),
    commit: request => {
      const now = next
      next = 'run'
      if (now === 'run') return s.storage.commit(request)
      if (now === 'late') late = () => s.storage.commit(request)
      return Promise.resolve({ kind: 'unknown', identity: request.identity, diagnostic: now })
    },
    query: async identity => {
      const land = late
      late = null
      if (land !== null) await land()
      const answer = await s.storage.query(identity)
      queries.push(`${identity.recall ?? 'recallable'} ${answer.kind}`)
      return answer
    },
  }
  const journal = createSessionLogJournal<string>({
    storage,
    tenantDomainLookup: { lookup: () => Promise.resolve({ kind: 'ready', domain: s.domain }) },
    sessionAccessCheck: {
      check: check =>
        Promise.resolve({ kind: 'allowed', evidence: evidence(`access/${check.operation}`) }),
    },
    combination: s.combination,
  }).forSession(s.access)
  const faultNext = (fault: 'late' | 'drop') => {
    next = fault
  }
  return { journal, queries, faultNext }
}

describe('an unknown write is decided from the execution record once the storage settles', () => {
  it('a write that lands while the storage is asked is recognised from er_operation and is not written again', async () => {
    const { s, open } = await opened('settled-landed')
    const landing = lateLanding(s)
    const request = await messageRequest(s, open.authority, 'message-landed')
    const before = count(s, 'er_operation')
    landing.faultNext('late')
    expect(await landing.journal.loopJournal.appendLoop(request)).toEqual({
      failure: { kind: 'commit-unknown', operation: request.operation },
    })
    expect(count(s, 'er_operation')).toBe(before)
    const ask = () =>
      landing.journal.journal.query({
        ...s.access,
        execution: s.execution,
        operation: request.operation,
      })
    expect(ok(await ask())).toMatchObject({ kind: 'committed' })
    expect(landing.queries).toEqual(['never settled'])
    expect(count(s, 'er_operation')).toBe(before + 1)
    const recalled = ok(await landing.journal.loopJournal.appendLoop(request))
    expect(ok(await ask())).toEqual({ kind: 'committed', receipt: recalled })
    expect(count(s, 'er_operation')).toBe(before + 1)
  })

  it('a write that never ran is excluded once the storage settles and er_operation has no row, and its retry writes once', async () => {
    const { s, open } = await opened('settled-dropped')
    const landing = lateLanding(s)
    const request = await messageRequest(s, open.authority, 'message-never-ran')
    const before = count(s, 'er_operation')
    landing.faultNext('drop')
    expect(await landing.journal.loopJournal.appendLoop(request)).toEqual({
      failure: { kind: 'commit-unknown', operation: request.operation },
    })
    const ask = () =>
      landing.journal.journal.query({
        ...s.access,
        execution: s.execution,
        operation: request.operation,
      })
    expect(ok(await ask())).toMatchObject({ kind: 'excluded' })
    expect(landing.queries).toEqual(['never settled'])
    expect(count(s, 'er_operation')).toBe(before)
    const loaded = await load(s)
    ok(await landing.journal.loopJournal.appendLoop({ ...request, expected: loaded.revision }))
    expect(count(s, 'er_operation')).toBe(before + 1)
  })
})

describe('the publication report (SPEC 发布观测)', () => {
  it('reports each publication once, with the bytes of the commands the storage was given', async () => {
    const { s, open } = await opened('report-committed')
    const reports: JournalPublicationReport[] = []
    const sent: number[] = []
    const request = await messageRequest(s, open.authority)
    ok(await reporting(s, reports, sent).loopJournal.appendLoop(request))
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({
      session: s.access.session,
      method: 'appendLoop',
      operation: request.operation,
      outcome: 'committed',
      diagnostic: null,
      recordBytes: sent[0],
    })
    expect(reports[0]!.bytes).toBeGreaterThan(reports[0]!.recordBytes)
    ok(
      await reporting(s, reports, sent).loopJournal.loadLoop({
        ...s.access,
        execution: s.execution,
      }),
    )
    expect(reports).toHaveLength(1)
  })

  it('a publication over a limit of the storage is refused in the words of the storage: which limit, how much, whose command', async () => {
    const { s, open } = await opened('report-refused-limit')
    const request = await messageRequest(s, open.authority)
    const reports: JournalPublicationReport[] = []
    const said = 'command_limit: maxCommandBytes 2100000 > 1048576 (participant execution-record)'
    const storage = refusing('command_limit', said)
    expect(await reporting(s, reports, [], storage).loopJournal.appendLoop(request)).toEqual({
      failure: storageRefused(said),
    })
    expect(reports).toEqual([
      expect.objectContaining({ diagnostic: `storage rejected the commit: ${said}` }),
    ])
  })

  it('content blocks the storage refuses to store are reported too, in the words of the storage', async () => {
    const { s, open } = await opened('report-refused-blocks')
    const message = assistantMessage('x'.repeat(300_000))
    const request = await messageRequest(s, open.authority, 'message-tail', message)
    const reports: JournalPublicationReport[] = []
    const said = 'command_limit: maxCommandBytes 1238542 > 1048576 (participant execution-record)'
    const refused = await reporting(
      s,
      reports,
      [],
      refusing('command_limit', said),
    ).loopJournal.appendLoop(request)
    expect(refused).toEqual({ failure: storageRefused(said) })
    expect(reports).toMatchObject([
      {
        method: 'blobs',
        outcome: 'unavailable',
        diagnostic: `storage rejected the commit: ${said}`,
      },
    ])
    expect(reports[0]?.blobBytes).toBeGreaterThan(200_000)
    expect(reports[0]?.blobBytes).toBeLessThanOrEqual(256 * 1024)
  })

  const CHUNK = 64 * 1024
  type Sent = Readonly<{ intent: string; bytes: number }>
  type Commit0 = Parameters<SqlStorage['commit']>[0]
  function chunking(
    s: SqlScene,
    sent: Sent[],
    failAt = 0,
    beforeRecord?: (request: Commit0) => Promise<void>,
  ) {
    let commits = 0
    let records = 0
    const storage: SqlStorage = {
      database: s.storage.database,
      registerCombination: input => s.storage.registerCombination(input),
      query: identity => s.storage.query(identity),
      read: (request, options) => s.storage.read(request, options),
      commit: (request, options) => {
        commits += 1
        if (commits === failAt)
          return Promise.resolve({
            kind: 'rejected_before_accept',
            identity: request.identity,
            reason: 'queue_full',
            diagnostic: null,
          } as never)
        for (const command of request.commands) {
          const facts = command.facts as { intent?: unknown }
          sent.push({
            intent: `${command.participant}:${String(facts.intent)}`,
            bytes: Buffer.byteLength(JSON.stringify(command), 'utf8'),
          })
        }
        const record = request.commands.some(
          command => (command.facts as { intent?: unknown }).intent === 'publish',
        )
        if (!record || beforeRecord === undefined || (records += 1) > 1)
          return s.storage.commit(request, options)
        return beforeRecord(request).then(() => s.storage.commit(request, options))
      },
    }
    return createSessionLogJournal<string>({
      storage,
      tenantDomainLookup: { lookup: () => Promise.resolve({ kind: 'ready', domain: s.domain }) },
      sessionAccessCheck: {
        check: request =>
          Promise.resolve({ kind: 'allowed', evidence: evidence(`access/${request.operation}`) }),
      },
      combination: s.combination,
      contentChunkBytes: CHUNK,
    }).forSession(s.access)
  }
  const longText = (): string =>
    Array.from({ length: 60_000 }, (_, at) => `段 ${String(at)} `).join('')
  const contentRows = (s: SqlScene) =>
    (s.controls?.select('SELECT digest, media, pending FROM sl_blob').rows ?? []).map(row => ({
      digest: String(row[0]),
      media: String(row[1]),
      pending: row[2] === 1n,
    }))
  const messageEntries = (s: SqlScene): number =>
    Number(
      s.controls?.select("SELECT COUNT(*) FROM sl_entry WHERE kind LIKE 'message.%'").rows[0]?.[0],
    )

  it('a message above the chunk budget is written ahead in commands within it, named by its record, and awaits nothing after', async () => {
    const { s, open } = await opened('chunked-message')
    const text = longText()
    expect(Buffer.byteLength(text)).toBeGreaterThan(8 * CHUNK)
    const request = await messageRequest(s, open.authority, 'message-tail', assistantMessage(text))
    const before = messageEntries(s)
    const sent: Sent[] = []
    ok(await chunking(s, sent).loopJournal.appendLoop(request))
    const ahead = sent.filter(item => item.intent === 'execution-record:blobs')
    expect(ahead.length).toBeGreaterThanOrEqual(8)
    for (const item of sent) expect(item.bytes).toBeLessThanOrEqual(CHUNK + 16 * 1024)
    expect(sent.find(item => item.intent === 'session:command')?.bytes).toBeLessThan(4096)
    expect(messageEntries(s)).toBe(before + 1)
    const rows = contentRows(s)
    expect(rows.filter(row => row.pending)).toEqual([])
    expect(rows.filter(row => row.media === 'application/vnd.omne.shared-json')).toHaveLength(2)
    expect(rows.filter(row => row.media === 'text/plain').length).toBeGreaterThanOrEqual(8)
  })

  async function commitsOfAChunkedMessage(): Promise<number> {
    const probe: Sent[] = []
    const { s, open } = await opened('chunked-crash-count')
    const request = await messageRequest(s, open.authority, 'm', assistantMessage(longText()))
    ok(await chunking(s, probe).loopJournal.appendLoop(request))
    return probe.filter(item => item.intent.startsWith('execution-record')).length
  }

  async function crashBefore(failAt: number): Promise<void> {
    const { s, open } = await opened(`chunked-crash-${String(failAt)}`)
    const request = await messageRequest(s, open.authority, 'm', assistantMessage(longText()))
    const before = messageEntries(s)
    const failed = await chunking(s, [], failAt).loopJournal.appendLoop(request)
    expect(failed).toHaveProperty('failure')
    expect(messageEntries(s)).toBe(before)
    expect(contentRows(s).filter(row => row.pending)).toEqual([])
    ok(await chunking(s, []).loopJournal.appendLoop(request))
    expect(messageEntries(s)).toBe(before + 1)
    const rows = contentRows(s)
    expect(rows.filter(row => row.pending)).toEqual([])
    expect(rows.filter(row => row.media === 'application/vnd.omne.shared-json')).toHaveLength(2)
  }

  it('writes the content again when a chunk of it is gone at the record that names it', async () => {
    const { s, open } = await opened('chunked-gone')
    const request = await messageRequest(s, open.authority, 'm', assistantMessage(longText()))
    const before = messageEntries(s)
    const sent: Sent[] = []
    const chunk = () => contentRows(s).find(row => row.media === 'text/plain' && row.pending)
    const gone = async (record: Commit0): Promise<void> => {
      const digest = chunk()?.digest
      if (digest === undefined) throw new Error('no chunk awaits the record')
      const dropped = await s.storage.commit({
        ...record,
        identity: {
          ...record.identity,
          operation: 'test-chunk-gone',
          operationKey: 'test-chunk-gone#1',
        },
        commands: [executionRecordDiscardFacts(s.access.tenant, [digest])],
      })
      expect(dropped.kind).toBe('committed')
    }
    ok(await chunking(s, sent, 0, gone).loopJournal.appendLoop(request))
    expect(sent.filter(item => item.intent === 'execution-record:publish')).toHaveLength(2)
    expect(messageEntries(s)).toBe(before + 1)
    expect(contentRows(s).filter(row => row.pending)).toEqual([])
  })

  const landsOnce =
    'a chunked message whose write stops before a commit leaves no record, and the same write then lands once with nothing left awaiting one'

  it(`${landsOnce}: before the first chunk, before the envelope and before the record`, async () => {
    const commits = await commitsOfAChunkedMessage()
    expect(commits).toBeGreaterThanOrEqual(9)
    for (const failAt of [1, commits - 1, commits]) await crashBefore(failAt)
  })

  // Real waiting: one scene on a real database for every commit of the write.
  it(`${landsOnce}: before every commit`, { tags: ['slow'] }, async () => {
    const commits = await commitsOfAChunkedMessage()
    for (let failAt = 1; failAt <= commits; failAt += 1) await crashBefore(failAt)
  })

  it('a refused publication and an unknown one each report once, with the diagnostic of the answer', async () => {
    const { s, open } = await opened('report-refused')
    const request = await messageRequest(s, open.authority)
    const reports: JournalPublicationReport[] = []
    const sent: number[] = []
    const refused = await reporting(
      s,
      reports,
      sent,
      refusing('command_limit'),
    ).loopJournal.appendLoop(request)
    expect(refused).toEqual({
      failure: storageRefused('command_limit'),
    })
    expect(reports).toEqual([
      expect.objectContaining({
        outcome: 'unavailable',
        diagnostic: expect.stringContaining('command_limit'),
        recordBytes: sent[0],
        operation: request.operation,
        execution: s.execution,
      }),
    ])
    const unknown = await reporting(s, reports, sent, ({ identity }) =>
      Promise.resolve({ kind: 'unknown', identity, diagnostic: 'reply_wait_expired' }),
    ).loopJournal.appendLoop(request)
    expect(unknown).toEqual({ failure: { kind: 'commit-unknown', operation: request.operation } })
    expect(reports.slice(1)).toEqual([
      expect.objectContaining({ outcome: 'commit-unknown', diagnostic: expect.any(String) }),
    ])
  })

  it('a report that throws leaves the answer of the call as it is', async () => {
    const { s, open } = await opened('report-throws')
    const request = await messageRequest(s, open.authority)
    const journal = createSessionLogJournal<string>({
      storage: s.storage,
      tenantDomainLookup: { lookup: () => Promise.resolve({ kind: 'ready', domain: s.domain }) },
      sessionAccessCheck: {
        check: input =>
          Promise.resolve({ kind: 'allowed', evidence: evidence(`access/${input.operation}`) }),
      },
      combination: s.combination,
      report: () => {
        throw new Error('the observer failed')
      },
    }).forSession(s.access)
    const receipt = ok(await journal.loopJournal.appendLoop(request))
    expect(Number(receipt.revision)).toBe(Number((await load(s)).revision))
  })
})
