// @module-tag slow
// Opens the real SQLite provider with its worker threads, closes it and opens the same files again.
import { afterEach, describe, expect, it } from 'vitest'
import {
  ingressOperations,
  type GuardCommand,
  type InputWithdrawal,
  type SessionCommand,
} from '@omne-harness/session-contract'
import {
  guard,
  operationId,
  ordinaryInput,
  sessionId,
} from '@omne-harness/session-contract/testing'
import { openRealApp, TENANT_A, textOf, type RealApp } from './fixtures/real-provider.ts'

const apps: RealApp[] = []
afterEach(async () => {
  for (const app of apps.splice(0).reverse()) await app.dispose()
})

async function open(root?: string): Promise<RealApp> {
  const app = await openRealApp(root === undefined ? {} : { root })
  apps.push(app)
  return app
}

const SESSION = sessionId('session-1')
const base = { tenant: TENANT_A, session: SESSION }
const ops = (acceptId: string) => ingressOperations(textOf(TENANT_A), SESSION, acceptId)

type Answer = Readonly<{ ok?: unknown; failure?: { kind: string } }>
type Receipt = Readonly<{ operation: string; revision: string; recovered: boolean }>

const commit = (a: RealApp, command: SessionCommand, guards: readonly GuardCommand[] = []) =>
  a.port.commit({ access: a.access(TENANT_A), command, guards }) as Promise<Answer>

// The guard the fixture gives an input sent through the login entry.
const accept = (a: RealApp, acceptId: string) =>
  commit(
    a,
    {
      kind: 'accept',
      input: { ...base, operation: ops(acceptId).message, value: ordinaryInput(acceptId) },
    },
    [guard('login', 'login-entry', 'present')],
  )

const recordCommand = (a: RealApp, acceptId: string) =>
  commit(a, {
    kind: 'recordCommand',
    input: {
      ...base,
      operation: ops(acceptId).command,
      name: 'omne:model',
      args: 'fast',
      acceptId,
    },
  })

const withdraw = (a: RealApp, acceptId: string) =>
  commit(a, {
    kind: 'withdrawInput',
    input: { ...base, operation: ops(acceptId).withdrawal, acceptId },
  })

const control = (a: RealApp, kind: 'archive' | 'unarchive', name: string) =>
  commit(a, { kind: 'control', input: { ...base, operation: operationId(name), intent: { kind } } })

const ok = <T>(answer: Answer, what: string): T => {
  expect(answer, what).toHaveProperty('ok')
  return answer.ok as T
}

describe('a withdrawal through the real provider', () => {
  it('holds across closing and opening the store, and across archive and unarchive', async () => {
    const first = await open()
    ok(await first.create(TENANT_A), 'create')
    expect(ok<InputWithdrawal>(await withdraw(first, 'a1'), 'withdraw a1').kind).toBe('withdrawn')
    const admitted = ok<Receipt>(await accept(first, 'a2'), 'accept a2')
    const confirmed = ok<InputWithdrawal>(await withdraw(first, 'a2'), 'withdraw a2')
    expect(confirmed).toMatchObject({
      kind: 'already-accepted',
      admitted: { operation: admitted.operation, revision: admitted.revision },
    })
    const recorded = ok<Receipt>(await recordCommand(first, 'a3'), 'record a3')
    expect(ok<InputWithdrawal>(await withdraw(first, 'a3'), 'withdraw a3')).toMatchObject({
      kind: 'already-accepted',
      admitted: { operation: recorded.operation },
    })
    expect(await first.close()).toHaveProperty('kind', 'closed')

    const again = await open(first.root)
    expect(await accept(again, 'a1')).toMatchObject({ failure: { kind: 'conflict' } })
    expect(await recordCommand(again, 'a1')).toMatchObject({ failure: { kind: 'conflict' } })
    expect(ok<InputWithdrawal>(await withdraw(again, 'a1'), 'withdraw a1 again')).toMatchObject({
      kind: 'withdrawn',
      receipt: { recovered: true },
    })
    expect(ok<InputWithdrawal>(await withdraw(again, 'a2'), 'withdraw a2 again')).toMatchObject({
      kind: 'already-accepted',
      admitted: { operation: admitted.operation },
      receipt: { recovered: true },
    })
    expect(ok<Receipt>(await accept(again, 'a2'), 'accept a2 again')).toMatchObject({
      operation: admitted.operation,
      recovered: true,
    })

    ok(await control(again, 'archive', 'archive-1'), 'archive')
    expect(ok<InputWithdrawal>(await withdraw(again, 'a4'), 'withdraw a4').kind).toBe('withdrawn')
    ok(await control(again, 'unarchive', 'unarchive-1'), 'unarchive')
    expect(await accept(again, 'a1')).toMatchObject({ failure: { kind: 'conflict' } })
    expect(await accept(again, 'a4')).toMatchObject({ failure: { kind: 'conflict' } })
    expect(ok<Receipt>(await accept(again, 'a5'), 'another input').recovered).toBe(false)
  }, 60_000)
})
