import { describe, expect, it } from 'vitest'
import { createTestAgentDependencies } from '@omne-harness/agent/testing'
import type { AgentEvent, MessageHandoff } from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { submitAccepting, type Ended } from '../src/submit.ts'
import {
  access,
  acceptedInput,
  evidence,
  execution,
  load,
  ok,
  open,
  operation,
  type Principal,
} from './journal-support.ts'

// What a later input into an execution answers, whatever drives it: Agent SPEC 139–142. The execution is opened in
// the test journal with no loop and no runtime; `over` is what the execution record reads as ended.
async function opened() {
  const { dependencies, controls } = createTestAgentDependencies<Principal>()
  await open(dependencies.journal)
  const prepares: Parameters<MessageHandoff<Principal>['prepare']>[0][] = []
  const handoff: MessageHandoff<Principal> = {
    ...dependencies.handoff,
    prepare: input => {
      prepares.push(input)
      return dependencies.handoff.prepare(input)
    },
  }
  const state = { over: false, read: succeed(false) as Awaited<ReturnType<Ended<Principal>>> }
  const ended: Ended<Principal> = async () => (state.over ? succeed(true) : state.read)
  const ports = { journal: dependencies.journal, handoff }
  const submit = (name: string, value = acceptedInput('input-2', 'second')) =>
    submitAccepting(
      ports,
      { ...access, execution: execution(), operation: operation(name), value },
      ended,
    )
  return { dependencies, controls, prepares, state, submit, ports, ended }
}

const snapshot = (
  dependencies: ReturnType<typeof createTestAgentDependencies<Principal>>['dependencies'],
) => load(dependencies.journal, execution())

const taken = (events: readonly AgentEvent[]) =>
  events.filter(event => event.body.kind === 'input-taken').length

function rejectingPrepare(input: Parameters<MessageHandoff<Principal>['prepare']>[0]) {
  const { principal: _principal, tenant: _tenant, ...rest } = input
  return succeed({
    request: rest.request,
    origin:
      rest.kind === 'submit'
        ? {
            kind: 'submit' as const,
            executionBinding: evidence(`binding/${rest.request.reference.execution}`),
            delivery: { kind: 'durable-view' as const },
          }
        : null,
    provider: { owner: 't', name: 'message-handoff', revision: '1', digest: 'd' },
    qualification: evidence('qualification'),
    record: evidence('handoff-record'),
    decision: { kind: 'rejected' as const, reason: 'too long', evidence: evidence('rejection') },
  })
}

describe('a later input into an execution', () => {
  it('is saved with the watermark in one revision, with no runtime: the attachment and the state stay, no input is taken', async () => {
    const { dependencies, submit } = await opened()
    const before = await snapshot(dependencies)
    const events = async () => {
      const read = ok(
        await dependencies.journal.output.read({
          ...access,
          execution: execution(),
          after: null,
          limit: 100,
        }),
      )
      if (read.kind !== 'page') throw new Error('a gap in a new execution')
      return taken(read.events)
    }
    const takenBefore = await events()

    const receipt = ok(await submit('submit-2'))

    expect(receipt).toMatchObject({
      operation: operation('submit-2'),
      execution: execution(),
      state: 'accepted',
    })
    const after = await snapshot(dependencies)
    expect(Number(after.revision)).toBe(Number(before.revision) + 1)
    expect(after.executionAttachment).toEqual(before.executionAttachment)
    expect(after.state).toEqual(before.state)
    const inputs = ok(
      await dependencies.journal.inputs({
        ...access,
        execution: execution(),
        watermark: after.inputWatermark,
      }),
    )
    expect(inputs.batch.ordered).toContain(acceptedInput('input-2').id)
    expect(await events()).toBe(takenBefore)
  })

  it('answers the original receipt to the same operation and to a new operation with the same input, and conflict to other content', async () => {
    const { dependencies, submit } = await opened()
    const first = ok(await submit('submit-2'))
    const accepted = await snapshot(dependencies)

    expect(ok(await submit('submit-2'))).toEqual(first)
    expect(ok(await submit('submit-2b'))).toMatchObject({
      operation: operation('submit-2b'),
      revision: first.revision,
    })
    expect(await submit('submit-2c', acceptedInput('input-2', 'other text'))).toEqual(
      fail({ kind: 'conflict', operation: operation('submit-2c') }),
    )
    expect((await snapshot(dependencies)).revision).toBe(accepted.revision)
  })

  it('after the end answers terminal to a new input without asking admission, and still the original receipt to an operation that succeeded before', async () => {
    const { prepares, state, submit } = await opened()
    const first = ok(await submit('submit-2'))
    state.over = true
    const asked = prepares.length

    expect(await submit('submit-3', acceptedInput('input-3'))).toEqual(fail({ kind: 'terminal' }))
    expect(prepares).toHaveLength(asked)
    expect(ok(await submit('submit-2'))).toEqual(first)
  })

  it('that admission rejects answers invalid value with the reason, saves nothing, and answers the same to a retry', async () => {
    const { dependencies, controls, submit } = await opened()
    const before = await snapshot(dependencies)
    controls.handoff.prepare.always(rejectingPrepare)

    const refused = await submit('submit-2')

    expect(refused).toEqual(
      fail({
        kind: 'invalid',
        field: 'value',
        reason: 'too long',
        rejected: { input: acceptedInput('input-2').id, evidence: evidence('rejection') },
      }),
    )
    expect(await submit('submit-2')).toEqual(refused)
    expect((await snapshot(dependencies)).revision).toBe(before.revision)
  })

  it('asks message admission with its submit entry: Ki is the execution, the operation and the input', async () => {
    const { prepares, submit } = await opened()
    const value = acceptedInput('input-2', 'second')

    ok(await submit('submit-2', value))

    expect(prepares).toEqual([
      {
        ...access,
        kind: 'submit',
        request: {
          kind: 'input',
          reference: {
            kind: 'input',
            execution: execution(),
            entry: operation('submit-2'),
            input: value.id,
          },
          entry: {
            kind: 'submit',
            operation: operation('submit-2'),
            execution: execution(),
            value,
          },
          source: { kind: 'external-input', input: value.id },
        },
      },
    ])
  })

  it('hands on a failure of message admission and of the end read, and saves nothing', async () => {
    const { dependencies, controls, state, submit } = await opened()
    const before = await snapshot(dependencies)
    const busy = fail({ kind: 'unavailable', owner: 'handoff', diagnostic: 'busy' } as const)
    controls.handoff.prepare.always(() => busy)
    expect(await submit('submit-2')).toEqual(busy)

    const down = fail({ kind: 'unavailable', owner: 'journal', diagnostic: 'down' } as const)
    state.read = down
    expect(await submit('submit-3', acceptedInput('input-3'))).toEqual(down)
    expect((await snapshot(dependencies)).revision).toBe(before.revision)
  })

  it('answers commit-unknown for its own operation when the journal submit throws', async () => {
    const { ports, ended } = await opened()
    const throwing = {
      ...ports,
      journal: {
        ...ports.journal,
        submit: () => Promise.reject(new Error('the connection dropped')),
      },
    }
    const input = {
      ...access,
      execution: execution(),
      operation: operation('submit-2'),
      value: acceptedInput('input-2'),
    }
    expect(await submitAccepting(throwing, input, ended)).toEqual(
      fail({ kind: 'commit-unknown', operation: operation('submit-2') }),
    )
  })
})
