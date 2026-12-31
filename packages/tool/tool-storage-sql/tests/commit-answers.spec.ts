import { randomBytes } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import type { CommitRejectReason, CommitResultV2, SqlStorage } from '@omne-harness/sql-contract'
import type { LedgerCommitInput, LedgerDomain, LedgerRecord } from '@omne-harness/tool'
import { decodeToolCallId } from '@omne-harness/tool-contract'
import {
  decodeToolBodyId,
  decodeToolInstanceId,
  decodeToolInstant,
  decodeToolRevision,
  signBodyPermit,
} from '@omne-harness/tool-contract/provider'
import { stageArguments } from '../src/arguments-store.ts'
import { stageDefinitions } from '../src/definition-writes.ts'
import { createSqlToolBodyStore, createSqlToolLedgerStore } from '../src/index.ts'
import { argumentsRefOf } from '../src/kept-text.ts'
import { resolveTenant } from '../src/tenant.ts'
import { openApp, TENANT_A, TENANT_B, type App } from './fixtures/app.ts'

const opened: App[] = []

afterEach(() => {
  for (const app of opened.splice(0)) app.close()
})

async function app(input: Parameters<typeof openApp>[0] = {}): Promise<App> {
  const created = await openApp(input)
  opened.push(created)
  return created
}

function decoded<T>(answer: { ok: T } | { failure: unknown }): T {
  if ('failure' in answer) throw new Error('fixture identity is not legal')
  return answer.ok
}

const revision = (text: string) => decoded(decodeToolRevision(text))
const callDomain: Extract<LedgerDomain, { kind: 'call' }> = {
  kind: 'call',
  tenant: TENANT_A,
  call: decoded(decodeToolCallId('call-1')),
}
const host = (key: string, value: unknown = key): LedgerRecord => ({
  kind: 'host',
  host: { key, value },
})

function commitOf(domain: LedgerDomain, ...records: LedgerRecord[]): LedgerCommitInput {
  return {
    domain,
    expected: revision('0'),
    revision: revision('1'),
    writes: records.map(record => ({ kind: 'put', record })),
  }
}

function refusing(
  a: App,
  reason: CommitRejectReason,
  diagnostic: string | null = null,
): SqlStorage {
  return {
    ...a.options.storage,
    commit: request =>
      Promise.resolve({
        kind: 'rejected_before_accept',
        identity: request.identity,
        reason,
        diagnostic,
      } as CommitResultV2),
  }
}

const TRANSIENT: readonly CommitRejectReason[] = [
  'closing',
  'cancelled',
  'queue_full',
  'writer_not_current',
  'domain_unavailable',
]
const DEFINITE: readonly CommitRejectReason[] = [
  'domain_quarantined',
  'field_missing',
  'unsupported_protocol',
  'participant_repeated',
  'facts_not_json',
  'command_limit',
  'combination_unregistered',
  'manifest_mismatch',
  'material_unavailable',
  'participant_not_in_combination',
  'participant_dependency_missing',
]

describe('a ledger commit rejected before acceptance', () => {
  it.each(TRANSIENT)('answers unavailable for the transient reason %s', async reason => {
    const a = await app()
    const store = createSqlToolLedgerStore({ ...a.options, storage: refusing(a, reason) })
    const answer = await store.commit(commitOf(callDomain, host('a')))
    expect(answer).toMatchObject({ kind: 'unavailable' })
    expect(answer.kind === 'unavailable' && answer.diagnostic).toContain(reason)
  })

  it.each(DEFINITE)('answers rejected for the definite reason %s', async reason => {
    const a = await app()
    const store = createSqlToolLedgerStore({ ...a.options, storage: refusing(a, reason) })
    expect(await store.commit(commitOf(callDomain, host('a')))).toEqual({
      kind: 'rejected',
      reason,
    })
  })

  it('carries the words of the storage, which name the limit and what was measured', async () => {
    const a = await app()
    const said = 'command_limit: maxCommandBytes 1048607 > 1048576 (participant tool)'
    const storage = refusing(a, 'command_limit', said)
    const store = createSqlToolLedgerStore({ ...a.options, storage })
    expect(await store.commit(commitOf(callDomain, host('a')))).toEqual({
      kind: 'rejected',
      reason: said,
    })
  })

  it('answers rejected when the real provider finds the command over its byte limit', async () => {
    const a = await app({ maxCommandBytes: 4096 })
    const answer = await a.store.commit(commitOf(callDomain, host('big', 'x'.repeat(8192))))
    expect(answer).toEqual({ kind: 'rejected', reason: 'command_limit' })
    expect(await a.store.read(callDomain)).toEqual({
      kind: 'complete',
      revision: '0',
      records: [],
    })
  })
})

describe('a write that goes before the ledger commit, or beside it, rejected before acceptance', () => {
  const chunk = new Uint8Array([1])
  const manifest = { chunks: 1, bytes: 1, digest: 'c'.repeat(64) }
  const bodies = (a: App, storage: SqlStorage) => {
    const permitKey = { secret: randomBytes(32) }
    const store = createSqlToolBodyStore({
      ...a.options,
      storage,
      permitKey,
      clock: { now: () => decoded(decodeToolInstant('2026-11-10T00:00:00.000Z')) },
    })
    const permit = signBodyPermit(permitKey, {
      tenant: TENANT_A,
      call: callDomain.call,
      body: decoded(decodeToolBodyId('body')),
      instance: decoded(decodeToolInstanceId('instance')),
      generation: '1',
      deadline: decoded(decodeToolInstant('2026-11-10T00:01:00.000Z')),
    })
    return { store, permit }
  }
  const long = 'x'.repeat(2_000_000)
  const refusedWrites = {
    'a body chunk': (a, storage) => {
      const { store, permit } = bodies(a, storage)
      return store.put(permit, 0, chunk)
    },
    'the seal of a body': (a, storage) => {
      const { store, permit } = bodies(a, storage)
      return store.seal(permit, manifest)
    },
    'the removal of a body': (a, storage) => {
      const { store, permit } = bodies(a, storage)
      return store.delete(permit.claims)
    },
    'the arguments of a request': async (a, storage) => {
      const at = await resolveTenant(a.options, TENANT_A)
      if (at.kind !== 'ready') throw new Error(at.diagnostic)
      const staged = await stageArguments(
        { ...a.options, storage },
        at.at,
        { tenant: at.at.tenant, kind: 'call', name: 'call-1' },
        [{ key: 'call', text: long, ...argumentsRefOf(long) }],
      )
      return staged.kind === 'failed' ? staged.commit : staged
    },
    'the text of a definition': async (a, storage) => {
      const at = await resolveTenant(a.options, TENANT_A)
      if (at.kind !== 'ready') throw new Error(at.diagnostic)
      const staged = await stageDefinitions(
        { ...a.options, storage },
        at.at,
        [{ digest: 'd'.repeat(64), adoption: 'long@1', text: long }],
        0,
        undefined,
      )
      return staged.kind === 'failed' ? staged.commit : staged
    },
  } satisfies Record<string, (a: App, storage: SqlStorage) => Promise<unknown>>

  describe.each(Object.entries(refusedWrites))('%s', (_what, write) => {
    it.each(TRANSIENT)('is unavailable for the transient reason %s, and says it', async reason => {
      const a = await app()
      expect(await write(a, refusing(a, reason, `said of ${reason}`))).toEqual({
        kind: 'unavailable',
        diagnostic: expect.stringContaining(`said of ${reason}`),
      })
    })

    it.each(DEFINITE)('is rejected for the definite reason %s, and says it', async reason => {
      const a = await app()
      expect(await write(a, refusing(a, reason, `said of ${reason}`))).toEqual({
        kind: 'rejected',
        reason: expect.stringContaining(`said of ${reason}`),
      })
    })
  })
})

describe('a ledger commit the participant rolled back without a revision stop', () => {
  it('answers rejected with the failure category, and nothing of it took effect', async () => {
    const a = await app()
    a.sqlite.failStatement(3)
    const answer = await a.store.commit(commitOf(callDomain, host('a'), host('b')))
    expect(answer).toMatchObject({ kind: 'rejected' })
    expect(answer.kind === 'rejected' && answer.reason.length).toBeGreaterThan(0)
    expect(await a.store.read(callDomain)).toEqual({
      kind: 'complete',
      revision: '0',
      records: [],
    })
  })
})

describe('a write set that is not strict JSON', () => {
  it('is rejected by the ledger store before any commit is sent', async () => {
    const a = await app()
    const before = a.faults.commits()
    expect(await a.store.commit(commitOf(callDomain, host('bad', 1n)))).toMatchObject({
      kind: 'rejected',
    })
    expect(a.faults.commits()).toBe(before)
  })
})

describe('a commit whose assertion names a domain of another tenant', () => {
  it('is rejected by the ledger store before any commit is sent', async () => {
    const a = await app()
    const before = a.faults.commits()
    const foreign: LedgerDomain = { kind: 'host', tenant: TENANT_B, key: 'guards' }
    expect(
      await a.store.commit({
        ...commitOf(callDomain, host('a')),
        asserts: [{ domain: foreign, revision: revision('0') }],
      }),
    ).toMatchObject({ kind: 'rejected' })
    expect(a.faults.commits()).toBe(before)
    expect(await a.store.read(callDomain)).toEqual({
      kind: 'complete',
      revision: '0',
      records: [],
    })
  })
})
