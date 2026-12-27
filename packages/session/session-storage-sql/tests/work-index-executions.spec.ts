import type { WorkSnapshot } from '@omne-harness/session-contract'
import { operationId, ordinaryInput, sessionId } from '@omne-harness/session-contract/testing'
import type { JsonValue, SqlStorage } from '@omne-harness/sql-contract'
import { describe, expect, it } from 'vitest'
import { canonicalText, encodeValue } from '../src/codec.ts'
import { createSessionStorage } from '../src/index.ts'
import { app, TENANT_A, type App } from './fixtures/app.ts'
import { activeRun, cancelRun, startRun } from './fixtures/real-provider.ts'

type Port = App['port']

const HANDLERS = new Set(['session.work-index', 'session.work-reads'])
const SESSION = 'session-1'

const ok = <T>(value: unknown): T => {
  expect(value, JSON.stringify(value)).toHaveProperty('ok')
  return (value as { ok: T }).ok
}

type Asked = Readonly<{ handler: string; bytes: number; listed: boolean; kind: unknown }>

function portOver(a: App) {
  const asked: Asked[] = []
  const storage: SqlStorage = {
    database: {},
    registerCombination: input => a.provider.storage.registerCombination(input),
    commit: request => a.provider.storage.commit(request),
    query: identity => a.provider.storage.query(identity),
    read: async (request, options) => {
      const result = await a.provider.storage.read(request, options)
      if (HANDLERS.has(request.handler)) {
        const input = request.input as Record<string, JsonValue>
        const executions = input['executions'] as Record<string, JsonValue> | undefined
        asked.push({
          handler: request.handler,
          bytes: JSON.stringify(input).length,
          listed: executions === undefined || 'list' in executions,
          kind:
            result.kind === 'read' ? (result.output as Record<string, JsonValue>)['kind'] : null,
        })
      }
      return result
    },
  }
  const port = createSessionStorage<string>({ ...a.storageOptions, storage })
  return { port, asked, over: { ...a, port } }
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

const INPUTS = 6

async function sessionOf(runs: number): Promise<App> {
  const a = await app()
  a.provider.answerWithoutCarried(true)
  ok(await a.create(TENANT_A))
  for (let run = 1; run <= runs; run += 1) {
    ok(await a.accept(TENANT_A, SESSION, `input-${String(run)}`))
    ok(await startRun(a, `start-run-${String(run)}`))
    ok(await cancelRun(a, activeRun(await readWork(a.port, a)).run, `cancel-${String(run)}`))
  }
  for (let input = 1; input <= INPUTS; input += 1)
    ok(await a.accept(TENANT_A, SESSION, `input-waits-${String(input)}`))
  return a
}

async function warmed(runs: number) {
  const a = await sessionOf(runs)
  const { port, asked, over } = portOver(a)
  await readWork(port, a)
  ok(await accept(port, a, 'input-warm'))
  await readWork(port, a)
  return { a, port, asked, over }
}

describe('the settled executions of a snapshot travel once', () => {
  it('an index read asks as much of a session of six rounds as of one of two, and lists no execution', async () => {
    const sizes: number[] = []
    for (const runs of [2, 6]) {
      const { a, port, asked } = await warmed(runs)
      const from = asked.length
      ok(await accept(port, a, 'input-later'))
      const held = await readWork(port, a)
      const after = asked.slice(from)
      expect(after.length).toBeGreaterThan(0)
      for (const one of after) expect(one, one.handler).toMatchObject({ listed: false })
      sizes.push(Math.max(...after.map(one => one.bytes)))
      expect(held.executions).toHaveLength(runs)
      sameAnswer(held, await readWork(portOver(a).port, a))
    }
    expect(sizes[1]).toBe(sizes[0])
  })

  it('a session with no settled execution is never asked a second time for its list', async () => {
    const { a, port, asked } = await warmed(0)
    ok(await accept(port, a, 'input-later'))
    const held = await readWork(port, a)
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.filter(one => one.kind === 'executions-needed')).toEqual([])
    expect(held.executions ?? []).toEqual([])
  })

  it('a round that starts and ends: the list is asked for once, then not again', async () => {
    const { a, port, asked, over } = await warmed(2)
    ok(await startRun(over, 'start-run-3'))
    const run = activeRun(await readWork(port, a)).run
    const from = asked.length
    ok(await cancelRun(over, run, 'cancel-3'))
    ok(await accept(port, a, 'input-7'))
    ok(await accept(port, a, 'input-8'))
    const held = await readWork(port, a)
    const after = asked.slice(from)
    expect(after.filter(one => one.kind === 'executions-needed')).toHaveLength(1)
    expect(after.filter(one => one.listed)).toHaveLength(1)
    expect(after.at(-1)).toMatchObject({ listed: false })
    expect(held.executions).toHaveLength(3)
    sameAnswer(held, await readWork(portOver(a).port, a))
  })
})
