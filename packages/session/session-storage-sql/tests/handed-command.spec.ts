import { describe, expect, it } from 'vitest'
import type { CommitRequestV2, CommitResultV2 } from '@omne-harness/sql-contract'
import { evidence, operationId, sessionId } from '@omne-harness/session-contract/testing'
import { app, TENANT_A, type App } from './fixtures/app.ts'

const LIMIT = 2_000

type Seen = Readonly<{ intent: unknown; answer: CommitResultV2['kind'] }>

const refusal = ({ identity }: CommitRequestV2): CommitResultV2 => ({
  kind: 'rejected_before_accept',
  identity,
  reason: 'command_limit',
  diagnostic: '',
})

/** A storage that refuses a Session command over `LIMIT`, and answers each commit as `answers` says where it says. */
async function narrow(
  answers: (intent: unknown, request: CommitRequestV2) => CommitResultV2 | null = () => null,
): Promise<Readonly<{ a: App; seen: Seen[]; waiting: () => number }>> {
  const a = await app()
  const { storage } = a.provider
  const commit = storage.commit.bind(storage)
  const seen: Seen[] = []
  storage.commit = async (request, options) => {
    const intents = request.commands.map(({ facts }) => facts['intent'])
    const intent = intents.find(each => each !== undefined)
    const large = request.commands.some(
      command => command.participant === 'session' && JSON.stringify(command).length > LIMIT,
    )
    const answer = large
      ? refusal(request)
      : (answers(intent, request) ?? (await commit(request, options)))
    seen.push({ intent, answer: answer.kind })
    return answer
  }
  const waiting = () =>
    a.provider.select('dom_0', 'SELECT digest FROM sl_blob WHERE pending = 1').rows.length
  return { a, seen, waiting }
}

describe('a create the storage refuses as too large', () => {
  it('goes ahead by its content, is named, and nothing of it waits afterwards', async () => {
    const { a, seen, waiting } = await narrow()
    expect(await a.create(TENANT_A)).toMatchObject({ ok: { receipt: { recovered: false } } })
    expect(seen).toEqual([
      { intent: 'command', answer: 'rejected_before_accept' },
      { intent: 'blobs', answer: 'committed' },
      { intent: 'handed', answer: 'committed' },
      { intent: 'discard', answer: 'committed' },
    ])
    expect(waiting()).toBe(0)
    expect(await a.create(TENANT_A)).toMatchObject({ ok: { receipt: { recovered: true } } })
  })

  it('is still the one operation it was: its name is committed under the identity it was refused under', async () => {
    const keys: unknown[] = []
    const { a } = await narrow((intent, { identity }) => {
      if (intent === 'handed') keys.push(identity.operationKey)
      return null
    })
    expect(await a.create(TENANT_A)).toHaveProperty('ok')
    const refused = JSON.stringify(['session-1', operationId('create-session-1'), 1])
    expect(keys).toEqual([refused])
  })

  it('answers the refusal it had where its content is not stored, and names nothing', async () => {
    const { a, seen } = await narrow((intent, request) =>
      intent === 'blobs' ? refusal(request) : null,
    )
    expect(await a.create(TENANT_A)).toEqual({
      failure: { kind: 'invalid', field: 'storage', reason: 'command_limit' },
    })
    expect(seen.map(({ intent }) => intent)).toEqual(['command', 'blobs', 'discard'])
  })

  it('is not handed over twice, and what waits is dropped, where the storage refuses its name too', async () => {
    const { a, seen, waiting } = await narrow((intent, request) =>
      intent === 'handed' ? refusal(request) : null,
    )
    expect(await a.create(TENANT_A)).toEqual({
      failure: { kind: 'invalid', field: 'storage', reason: 'command_limit' },
    })
    expect(seen.map(({ intent }) => intent)).toEqual(['command', 'blobs', 'handed', 'discard'])
    expect(waiting()).toBe(0)
  })

  it('keeps what waits while it is not known whether the commit that names it is there', async () => {
    const { a, seen, waiting } = await narrow((intent, { identity }) =>
      intent === 'handed'
        ? ({ kind: 'unknown', identity, diagnostic: 'lost' } as CommitResultV2)
        : null,
    )
    expect(await a.create(TENANT_A)).toMatchObject({ failure: { kind: 'commit-unknown' } })
    expect(seen.at(-1)).toEqual({ intent: 'handed', answer: 'unknown' })
    expect(waiting()).toBeGreaterThan(0)
  })

  it('goes the same way when it completes an initialization', async () => {
    const { a, seen } = await narrow()
    expect(await a.create(TENANT_A)).toHaveProperty('ok')
    const from = seen.length
    const failed = {
      kind: 'failed' as const,
      diagnostic: 'x'.repeat(LIMIT),
      recovery: evidence('recovery'),
    }
    await a.port.commit({
      access: a.access(TENANT_A, 'session-1'),
      command: {
        kind: 'completeInitialization',
        input: {
          tenant: TENANT_A,
          session: sessionId('session-1'),
          operation: operationId('complete'),
          result: { owner: 'context', item: 'a', result: failed },
        },
      },
      guards: [],
    })
    expect(seen.slice(from).map(({ intent }) => intent)).toEqual([
      'command',
      'blobs',
      'handed',
      'discard',
    ])
  })

  it('is the only kind of command handed over: an input over the limit is refused as before', async () => {
    const { a, seen } = await narrow()
    expect(await a.create(TENANT_A)).toHaveProperty('ok')
    const from = seen.length
    expect(await a.accept(TENANT_A, 'session-1', 'x'.repeat(LIMIT))).toMatchObject({
      failure: { kind: 'invalid', field: 'storage' },
    })
    expect(seen.slice(from).map(({ intent }) => intent)).toEqual(['command'])
  })
})
