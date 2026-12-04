import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  ingressOperations,
  type InputWithdrawal,
  type SessionCommand,
  type SessionOperationId,
  type SessionTransactionPort,
} from '@omne-harness/session-contract'
import { operationId, ordinaryInput, sessionId } from '@omne-harness/session-contract/testing'
import { createSessionStorage } from '../src/index.ts'
import { app, TENANT_A, textOf, type App } from './fixtures/app.ts'

// The writer against the model of verification/models/input-withdrawal/InputWithdrawal.tla
// (session-contract): one session, inputs under fixed accept ids, each parsed the same way every
// time it is sent; withdrawals, archive, unarchive and a new port over the same store in any order.

const SESSION = sessionId('session-1')
const base = { tenant: TENANT_A, session: SESSION }
const ops = (acceptId: string) => ingressOperations(textOf(TENANT_A), SESSION, acceptId)

type Port = SessionTransactionPort<string>
type Answer = Readonly<{ ok?: unknown; failure?: { kind: string } }>

const commit = (a: App, port: Port, command: SessionCommand) =>
  port.commit({ access: a.access(TENANT_A), command, guards: [] }) as Promise<Answer>

/** Sends the input under its accept id, as the message it is or the command it parses into. */
const send = (a: App, port: Port, acceptId: string, as: 'message' | 'command') =>
  commit(
    a,
    port,
    as === 'message'
      ? {
          kind: 'accept',
          input: { ...base, operation: ops(acceptId).message, value: ordinaryInput(acceptId) },
        }
      : {
          kind: 'recordCommand',
          input: {
            ...base,
            operation: ops(acceptId).command,
            name: 'omne:model',
            args: 'fast',
            acceptId,
          },
        },
  )

const withdraw = (a: App, port: Port, acceptId: string) =>
  commit(a, port, {
    kind: 'withdrawInput',
    input: { ...base, operation: ops(acceptId).withdrawal, acceptId },
  })

const control = (a: App, port: Port, kind: 'archive' | 'unarchive', name: string) =>
  commit(a, port, {
    kind: 'control',
    input: { ...base, operation: operationId(name), intent: { kind } },
  })

const committed = async (a: App, port: Port, operation: SessionOperationId): Promise<boolean> => {
  const answer = (await port.queryOperation({ ...a.access(TENANT_A), operation })) as Answer
  if (answer.ok === undefined) throw new Error(`queryOperation: ${JSON.stringify(answer)}`)
  return (answer.ok as { kind: string }).kind === 'committed'
}

const ok = <T>(answer: Answer, what: string): T => {
  expect(answer, what).toHaveProperty('ok')
  return answer.ok as T
}

type Receipt = Readonly<{ operation: string; revision: string; recovered: boolean }>

describe('a withdrawal on the real writer', () => {
  it('withdraws an input not yet sent; the input and its command are refused after it', async () => {
    const a = await app()
    ok(await a.create(TENANT_A), 'create')
    const port = a.port
    expect(ok<InputWithdrawal>(await withdraw(a, port, 'a1'), 'withdraw').kind).toBe('withdrawn')
    expect(await send(a, port, 'a1', 'message')).toMatchObject({ failure: { kind: 'conflict' } })
    expect(await send(a, port, 'a1', 'command')).toMatchObject({ failure: { kind: 'conflict' } })
    expect(await committed(a, port, ops('a1').message)).toBe(false)
    expect(await committed(a, port, ops('a1').command)).toBe(false)
  })

  it('confirms an input admitted as a message, with the receipt of that admission', async () => {
    const a = await app()
    ok(await a.create(TENANT_A), 'create')
    const admitted = ok<Receipt>(await send(a, a.port, 'a1', 'message'), 'accept')
    const answer = ok<InputWithdrawal>(await withdraw(a, a.port, 'a1'), 'withdraw')
    expect(answer).toMatchObject({
      kind: 'already-accepted',
      admitted: { operation: admitted.operation, revision: admitted.revision },
    })
    expect(ok<Receipt>(await send(a, a.port, 'a1', 'message'), 'again')).toMatchObject({
      operation: admitted.operation,
      recovered: true,
    })
  })

  it('confirms an input recorded as a command, with the receipt of the command', async () => {
    const a = await app()
    ok(await a.create(TENANT_A), 'create')
    const recorded = ok<Receipt>(await send(a, a.port, 'a1', 'command'), 'record')
    expect(recorded.operation).toBe(ops('a1').command)
    expect(ok<InputWithdrawal>(await withdraw(a, a.port, 'a1'), 'withdraw')).toMatchObject({
      kind: 'already-accepted',
      admitted: { operation: recorded.operation },
    })
  })

  it('decides on an archived session, and unarchiving does not reopen the input', async () => {
    const a = await app()
    ok(await a.create(TENANT_A), 'create')
    ok(await control(a, a.port, 'archive', 'archive-1'), 'archive')
    expect(ok<InputWithdrawal>(await withdraw(a, a.port, 'a1'), 'withdraw').kind).toBe('withdrawn')
    ok(await control(a, a.port, 'unarchive', 'unarchive-1'), 'unarchive')
    expect(await send(a, a.port, 'a1', 'message')).toMatchObject({ failure: { kind: 'conflict' } })
  })

  it('reads the facts from the store, not from a port that saw them', async () => {
    const a = await app()
    ok(await a.create(TENANT_A), 'create')
    ok(await withdraw(a, a.port, 'a1'), 'withdraw')
    const fresh = createSessionStorage<string>(a.storageOptions)
    expect(await send(a, fresh, 'a1', 'command')).toMatchObject({ failure: { kind: 'conflict' } })
    expect(ok<InputWithdrawal>(await withdraw(a, fresh, 'a1'), 'again')).toMatchObject({
      kind: 'withdrawn',
      receipt: { recovered: true },
    })
  })
})

// The model: each accept id is open, admitted, withdrawn or confirmed (admitted, then withdrawn).
type State = 'open' | 'admitted' | 'withdrawn' | 'confirmed'
type Act =
  | Readonly<{ kind: 'send' | 'withdraw'; input: number }>
  | Readonly<{ kind: 'toggle-archive' }>
  | Readonly<{ kind: 'new-port' }>

const INPUTS = ['a1', 'a2', 'a3'] as const
const input = fc.integer({ min: 0, max: INPUTS.length - 1 })
const acts = fc.array(
  fc.oneof(
    { weight: 4, arbitrary: input.map((at): Act => ({ kind: 'send', input: at })) },
    { weight: 4, arbitrary: input.map((at): Act => ({ kind: 'withdraw', input: at })) },
    { weight: 2, arbitrary: fc.constant<Act>({ kind: 'toggle-archive' }) },
    { weight: 1, arbitrary: fc.constant<Act>({ kind: 'new-port' }) },
  ),
  { minLength: 1, maxLength: 14 },
)
// How each accept id parses, fixed for one run: the model holds the parse of an input fixed.
const parses = fc.tuple(
  ...INPUTS.map(() => fc.constantFrom<'message' | 'command'>('message', 'command')),
)

describe('the writer refines the model of a withdrawal', () => {
  it(
    'answers as the model does after any run of sends, withdrawals, archives and new ports',
    { timeout: 120_000 },
    async () => {
      await fc.assert(
        fc.asyncProperty(parses, acts, async (as, plan) => {
          const a = await app()
          ok(await a.create(TENANT_A), 'create')
          let port: Port = a.port
          let archived = false
          const state = new Map<string, State>(INPUTS.map(id => [id, 'open']))
          const admission = new Map<string, Receipt>()
          const decided = new Map<string, InputWithdrawal['kind']>()
          let serial = 0
          // The mapping from the store to the model: O or C committed is admitted; W committed is withdrawn.
          const mapped = async (): Promise<void> => {
            for (const id of INPUTS) {
              const admitted =
                (await committed(a, port, ops(id).message)) ||
                (await committed(a, port, ops(id).command))
              const withdrawn = await committed(a, port, ops(id).withdrawal)
              const s = state.get(id)
              expect({ id, admitted, withdrawn }).toEqual({
                id,
                admitted: s === 'admitted' || s === 'confirmed',
                withdrawn: s === 'withdrawn' || s === 'confirmed',
              })
            }
          }
          for (const act of plan) {
            serial += 1
            if (act.kind === 'new-port') port = createSessionStorage<string>(a.storageOptions)
            else if (act.kind === 'toggle-archive') {
              ok(
                await control(
                  a,
                  port,
                  archived ? 'unarchive' : 'archive',
                  `control-${String(serial)}`,
                ),
                'control',
              )
              archived = !archived
            } else {
              const id = INPUTS[act.input] ?? 'a1'
              const parse = as[act.input] ?? 'message'
              const s = state.get(id)
              if (act.kind === 'send') {
                const answer = await send(a, port, id, parse)
                if (s === 'withdrawn')
                  expect(answer).toMatchObject({ failure: { kind: 'conflict' } })
                else if (s === 'admitted' || s === 'confirmed')
                  expect(ok<Receipt>(answer, 'recall')).toMatchObject({
                    operation: admission.get(id)?.operation,
                    recovered: true,
                  })
                else if (archived) expect(answer).toHaveProperty('failure')
                else {
                  admission.set(id, ok<Receipt>(answer, 'admit'))
                  state.set(id, 'admitted')
                }
              } else {
                const answer = ok<InputWithdrawal>(await withdraw(a, port, id), 'withdraw')
                const expected =
                  s === 'open' || s === 'withdrawn' ? 'withdrawn' : 'already-accepted'
                expect(answer.kind).toBe(expected)
                expect(answer.receipt.recovered).toBe(s === 'withdrawn' || s === 'confirmed')
                if (answer.kind === 'already-accepted')
                  expect(answer.admitted.operation).toBe(admission.get(id)?.operation)
                const first = decided.get(id)
                if (first !== undefined) expect(answer.kind).toBe(first)
                decided.set(id, answer.kind)
                state.set(id, s === 'open' || s === 'withdrawn' ? 'withdrawn' : 'confirmed')
              }
            }
            await mapped()
          }
        }),
        { numRuns: 40 },
      )
    },
  )
})
