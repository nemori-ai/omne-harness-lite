import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { commandDigest, type SessionCommand } from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  creation,
  initializationFixtureFacts,
  initializationFixtureGuard,
  operationId,
  ordinaryInput,
  sessionId,
  testingIntakeGuards,
  testingTenant,
} from '@omne-harness/session-contract/testing'
import type { RecordedReply } from '@omne-harness/sql-contract'
import { sessionCommitDigest } from '../src/commit-basis.ts'
import rawParticipant from '../src/worker/participant.ts'
import ordinaryBasis from '../src/worker/ordinary-basis.ts'
import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import type { JsonValue } from '@omne-harness/sql-contract'
import { migratedPort } from './fixtures/sqlite-storage.ts'

const participant: ParticipantModule = {
  ...rawParticipant,
  execute(facts, port) {
    const shared = new Map<string, JsonValue>()
    const transaction = {
      ...port,
      requireFact: (key: { key: string; protocol: string }) => {
        const value = shared.get(JSON.stringify(key))
        if (value === undefined) throw new Error('missing test fact')
        return value
      },
      provideFact: (key: { key: string; protocol: string }, value: JsonValue) => {
        shared.set(JSON.stringify(key), value)
      },
    }
    const prepared = ordinaryBasis.execute(
      { commandsDigest: sessionCommitDigest([{ participant: 'session', facts }]) },
      transaction,
    )
    return prepared.kind === 'participated' ? rawParticipant.execute(facts, transaction) : prepared
  },
}

const root = new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const tenant = testingTenant('org_c0nf0rmance000000000000000', 'acc_c0nf0rmance000000000000000')

function createCommand(): { command: SessionCommand; guards: never[] } {
  const command: SessionCommand = {
    kind: 'create',
    input: {
      tenant,
      session: sessionId('participants-1'),
      operation: operationId('create-participants-1'),
      creation: creation(),
    },
  }
  const guards = [
    initializationFixtureGuard(
      initializationFixtureFacts(command, null, adoptedInitializationFixture(command)),
    ),
    ...testingIntakeGuards(command),
  ] as never[]
  return { command, guards }
}

describe('the ./participants entry', () => {
  it('exports the vocabulary and nothing that builds a port', async () => {
    const entry = (await import('@omne-harness/session-storage-sql/participants')) as Record<
      string,
      unknown
    >
    expect(Object.keys(entry).sort()).toEqual([
      'EXECUTION_BATCH_MAX_FACTS',
      'EXECUTION_FACT_MAX_BYTES',
      'EXECUTION_ITEM_KEYS_A_READ',
      'EXECUTION_RECORD_HANDLERS',
      'EXECUTION_RECORD_PARTICIPANT',
      'EXECUTION_RECORD_PROTOCOL',
      'READ_PAGE_ROWS',
      'RunLiveSchema',
      'SESSION_COMMIT_BASIS',
      'SESSION_COMPACTION_INPUT_CHECK_HANDLER',
      'SESSION_EXECUTION_HANDLER',
      'SESSION_EXECUTION_RUN_END_HANDLER',
      'SESSION_EXECUTION_SESSION_HANDLER',
      'SESSION_FORK_CALL_HANDLER',
      'SESSION_FROZEN_MESSAGES_HANDLER',
      'SESSION_HISTORY_ROOT_HANDLER',
      'SESSION_INPUT_HANDLER',
      'SESSION_INPUT_SOURCES_HANDLER',
      'SESSION_LOG_PARTICIPANTS',
      'SESSION_ORDINARY_BASIS',
      'SESSION_PARTICIPANT',
      'SESSION_PERMISSION_CURRENT_FACT',
      'SESSION_PERMISSION_CURRENT_HANDLER',
      'SESSION_PERMISSION_GUARD',
      'SESSION_PERMISSION_MODE_HANDLER',
      'SESSION_PROTOCOL',
      'SESSION_READ_PROTOCOL',
      'SESSION_RUN_LIVE_FACT',
      'SESSION_RUN_LIVE_GUARD',
      'SESSION_WORK_HANDLER',
      'SessionCommitBasisSchema',
      'admittedMessageDigest',
      'blobDigest',
      'blobRows',
      'contentBatches',
      'decodeExecutionBlobsReply',
      'decodeExecutionRecordBlob',
      'decodeExecutionRecordBlobs',
      'decodeExecutionRecordEvents',
      'decodeExecutionRecordFacts',
      'decodeExecutionRecordItems',
      'decodeExecutionRecordOpen',
      'decodeExecutionRecordOpenItems',
      'decodeExecutionRecordOperation',
      'decodeExecutionRecordReply',
      'decodeExecutionRecordRetired',
      'decodeExecutionRequestChoices',
      'decodeExecutionRequestKeys',
      'decodeExecutionSessionAdoption',
      'decodeExecutionSweepReply',
      'decodePreadmissionRecord',
      'decodePreadmissionReply',
      'decodeSessionExecution',
      'decodeSessionExecutionRunEnd',
      'decodeSessionForkCall',
      'decodeSessionHistoryRoot',
      'decodeSessionInput',
      'decodeSessionPermissionCurrent',
      'decodeSessionPermissionMode',
      'decodeSessionPermissionRead',
      'decodeSessionReply',
      'decodeSessionWork',
      'executionRecordBlobFacts',
      'executionRecordDiscardFacts',
      'executionRecordFacts',
      'executionRecordSweepFacts',
      'frozenHistoryClaim',
      'planPublishedCount',
      'preadmissionFacts',
      'publishedCountsOf',
      'readCachedSessionWork',
      'readSessionExecution',
      'registerSessionNotifier',
      'runLiveGuardFacts',
      'sessionAtRest',
      'sessionCheckDigest',
      'sessionCheckFacts',
      'sessionCommandFacts',
      'sessionCommitCommands',
      'sessionCommitDigest',
      'sessionLookupAnswer',
      'sessionLookupCommands',
      'sessionPermissionGuardFacts',
      'throughSessionLog',
    ])
    expect(entry['SESSION_LOG_PARTICIPANTS']).toEqual([
      'execution-record',
      'session-ordinary-basis',
      'session',
    ])
  })

  const valuesOf = (file: string): (string | undefined)[] =>
    [
      ...readFileSync(join(root, 'src', file), 'utf8').matchAll(
        /^import (?!type )[\s\S]*?from '([^']+)'/gm,
      ),
    ].map(match => match[1])

  it('imports pure intake rules, the codec, the shared content split, the reply reader and the work cache: no port, context or commit module', () => {
    expect(valuesOf('participants.ts')).toEqual([
      './commit-basis.ts',
      '@omne-harness/session-contract',
      './codec.ts',
      './compact-codec.ts',
      './work-cache.ts',
      './shared-content.ts',
      './session-reply.ts',
      './execution-record-codec.ts',
    ])
    expect(valuesOf('shared-content.ts')).toEqual(['@omne-harness/sql-contract', './codec.ts'])
    expect(valuesOf('execution-record-codec.ts')).toEqual(['./session-reply.ts'])
  })

  it('re-exports the one landing, which takes values only from the execution index, the reply reader and the work cache', () => {
    const text = readFileSync(join(root, 'src', 'participants.ts'), 'utf8')
    expect(text).toContain("} from './committed.ts'")
    expect(valuesOf('committed.ts')).toEqual([
      './execution-read.ts',
      './session-reply.ts',
      './session-projection.ts',
      './work-cache.ts',
    ])
    expect(valuesOf('session-reply.ts')).toEqual([
      '@omne-harness/legal-identity',
      './codec.ts',
      './session-projection.ts',
    ])
  })
})

describe('the session command facts', () => {
  it.each([
    0,
    '2',
    true,
    null,
    [],
    {},
    { maxPendingInputs: '2', maxInputBytes: 1024 },
    { maxPendingInputs: 0, maxInputBytes: 1024 },
  ])('rejects malformed trusted intake configuration before committing: %j', async intakeLimits => {
    const { sessionCommandFacts } = await import('../src/participants.ts')
    const { command, guards } = createCommand()
    const { port } = migratedPort()
    const facts = sessionCommandFacts(command, guards)
    expect(participant.execute({ ...facts.facts, intakeLimits }, port)).toMatchObject({
      kind: 'unsupported',
      basis: { reason: 'invalid intake limits' },
    })
    expect(participant.execute(facts.facts, port)).toMatchObject({ kind: 'participated' })
  })

  it.each(['create', 'recordMessage'] as const)(
    'names the message of a %s by its digest instead of carrying it, and changes nothing else',
    async kind => {
      const { sessionCommandFacts } = await import('../src/participants.ts')
      const { message } = ordinaryInput('in-1', 'Said once.')
      const { command: created, guards } = createCommand()
      const asked = creation()
      const commandWith = (body: unknown) =>
        (kind === 'create'
          ? {
              kind,
              input: {
                ...created.input,
                creation: { ...asked, initial: { ...ordinaryInput('in-1', ''), message: body } },
              },
            }
          : {
              kind,
              input: { ...created.input, value: { message: body, consumption: null } },
            }) as unknown as SessionCommand
      const named = sessionCommandFacts(commandWith(message), guards, undefined, null, 'sha256:m')
      const bare = sessionCommandFacts(commandWith(null), guards)
      expect(named.facts).toEqual({ ...bare.facts, messageBody: 'sha256:m' })
      expect(JSON.stringify(sessionCommandFacts(commandWith(message), guards))).toContain(
        'Said once.',
      )
    },
  )

  it('the session module executes them and the decoder reads its answer and digest', async () => {
    const { sessionCommandFacts, decodeSessionReply } = await import('../src/participants.ts')
    const { command, guards } = createCommand()
    const { port } = migratedPort()
    const facts = sessionCommandFacts(command, guards)
    expect(facts.participant).toBe('session')
    const reply = participant.execute(facts.facts, port) as RecordedReply
    const decoded = decodeSessionReply(reply)
    expect(decoded.kind).toBe('participated')
    if (decoded.kind !== 'participated') return
    expect(decoded.digest).toBe(commandDigest(command))
    expect(decoded.recovered).toBe(false)
    const again = decodeSessionReply(participant.execute(facts.facts, port) as RecordedReply)
    expect(again).toMatchObject({ kind: 'participated', recovered: true })
  })

  it('decodes a stopping reply of each kind', async () => {
    const { decodeSessionReply } = await import('../src/participants.ts')
    expect(
      decodeSessionReply({ kind: 'conflict', basis: { failure: { kind: 'changed' } } }),
    ).toEqual({ kind: 'stopped', failure: { kind: 'changed' } })
    expect(decodeSessionReply({ kind: 'unsupported', basis: { reason: 'no' } })).toEqual({
      kind: 'unsupported',
      reason: 'no',
    })
    expect(
      decodeSessionReply({ kind: 'failed', category: 'sql_error', diagnostic: 'disk' }),
    ).toEqual({ kind: 'failed', diagnostic: 'sql_error: disk' })
    expect(decodeSessionReply({ kind: 'participated', response: { result: 1 } })).toEqual({
      kind: 'failed',
      diagnostic: 'a session reply without a digest',
    })
  })
})
