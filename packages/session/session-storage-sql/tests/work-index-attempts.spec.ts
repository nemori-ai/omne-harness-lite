import type { SessionHistoryIndex, WorkSnapshot } from '@omne-harness/session-contract'
import { operationId, ordinaryInput, sessionId } from '@omne-harness/session-contract/testing'
import type { JsonValue, SqlStorage } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { canonicalText, decodeValue, encodeValue } from '../src/codec.ts'
import { createSessionStorage } from '../src/index.ts'
import { app, TENANT_A, type App } from './fixtures/app.ts'
import { activeRun, cancelRun, startRun } from './fixtures/real-provider.ts'

type Port = App['port']

const INDEX = 'session.work-index'
const SESSION = 'session-1'

const ok = <T>(value: unknown): T => {
  expect(value, JSON.stringify(value)).toHaveProperty('ok')
  return (value as { ok: T }).ok
}

type Answered = Readonly<{ handler: string; asked: JsonValue; held: unknown; attempts: number }>

function attemptsSent(handler: string, output: Readonly<Record<string, JsonValue>>): number {
  if (handler === INDEX)
    return (decodeValue(output['index'] as JsonValue) as SessionHistoryIndex).attempts.length
  const basis = decodeValue(output['basis'] as JsonValue) as Readonly<{
    index: SessionHistoryIndex
    reads: Readonly<{ attempts: readonly unknown[] }>
  }>
  return basis.index.attempts.length + basis.reads.attempts.length
}

function portOver(a: App) {
  const answered: Answered[] = []
  const storage: SqlStorage = {
    database: {},
    registerCombination: input => a.provider.storage.registerCombination(input),
    commit: request => a.provider.storage.commit(request),
    query: identity => a.provider.storage.query(identity),
    read: async (request, options) => {
      const result = await a.provider.storage.read(request, options)
      const output = result.kind === 'read' ? (result.output as Record<string, JsonValue>) : {}
      if (output['kind'] === 'index' || output['kind'] === 'basis')
        answered.push({
          handler: request.handler,
          asked: (request.input as Record<string, JsonValue>)['held'] ?? null,
          held: output['held'],
          attempts: attemptsSent(request.handler, output),
        })
      return result
    },
  }
  const port = createSessionStorage<string>({ ...a.storageOptions, storage })
  return { port, answered, over: { ...a, port } }
}

const readWork = async (port: Port, a: App): Promise<WorkSnapshot> =>
  ok<WorkSnapshot>(await port.readWork(a.access(TENANT_A)))

const sameAnswer = (left: WorkSnapshot, right: WorkSnapshot): void =>
  expect(canonicalText(encodeValue(left))).toBe(canonicalText(encodeValue(right)))

const accept = (port: Port, a: App, input: string) =>
  port.commit({
    access: a.access(TENANT_A),
    command: {
      kind: 'accept',
      input: {
        tenant: TENANT_A,
        session: sessionId(SESSION),
        operation: operationId(`accept-${input}`),
        value: ordinaryInput(input),
      },
    },
    guards: [],
  })

async function sessionOf(runs: number): Promise<App> {
  const a = await app()
  a.provider.answerWithoutCarried(true)
  ok(await a.create(TENANT_A))
  for (let run = 1; run <= runs; run += 1) {
    ok(await a.accept(TENANT_A, SESSION, `input-${String(run)}`))
    ok(await startRun(a, `start-run-${String(run)}`))
    ok(await cancelRun(a, activeRun(await readWork(a.port, a)).run, `cancel-${String(run)}`))
  }
  return a
}

describe('the attempts of the index travel once', () => {
  it.each([2, 6])(
    'a session of %i attempts: an index read whose caller holds them is answered without them',
    async runs => {
      const a = await sessionOf(runs)
      const { port, answered } = portOver(a)
      await readWork(port, a)
      ok(await accept(port, a, 'input-later'))
      const held = await readWork(port, a)
      expect(held.historyIndex?.attempts).toHaveLength(runs)
      const from = answered.length
      ok(await accept(port, a, 'input-last'))
      const last = await readWork(port, a)
      const after = answered.slice(from)
      expect(after.length).toBeGreaterThan(0)
      for (const answer of after) {
        expect(answer.asked, answer.handler).toMatch(/^[0-9a-f]{64}$/u)
        expect(answer, answer.handler).toMatchObject({ held: true, attempts: 0 })
      }
      expect(last.historyIndex?.attempts).toBe(held.historyIndex?.attempts)
      sameAnswer(last, await readWork(portOver(a).port, a))
    },
  )

  it('one more attempt: the read is answered with all of them, and the next one without', async () => {
    const a = await sessionOf(2)
    const { port, answered, over } = portOver(a)
    await readWork(port, a)
    ok(await accept(port, a, 'input-3'))
    ok(await startRun(over, 'start-run-3'))
    const grown = await readWork(port, a)
    expect(grown.historyIndex?.attempts).toHaveLength(3)
    expect(answered.at(-1)).toMatchObject({ held: false, attempts: 3 })
    ok(await accept(port, a, 'input-4'))
    const held = await readWork(port, a)
    expect(answered.at(-1)).toMatchObject({ held: true, attempts: 0 })
    expect(held.historyIndex?.attempts).toBe(grown.historyIndex?.attempts)
    sameAnswer(held, await readWork(portOver(a).port, a))
  })
})
