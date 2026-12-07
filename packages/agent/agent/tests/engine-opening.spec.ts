import { describe, expect, it } from 'vitest'
import {
  createScriptedMessageHandoff,
  createTestAgentDependencies,
  testEvidence,
} from '@omne-harness/agent/testing'
import type {
  AgentInstanceId,
  Failure,
  InitialInputs,
  LoopJournalOpen,
  LoopRecordRead,
  MessageHandoff,
} from '@omne-harness/agent-contract'
import type { Outcome } from '@omne-harness/operation-result'
import { fail, succeed } from '@omne-harness/operation-result'
import { createLoopRuntime, type LoopRuntime } from '../src/engine/runtime.ts'
import { OFFICIAL_LOOP } from '../src/official-loop/index.ts'
import { options } from './factory-support.ts'
import {
  acceptedInput,
  adoptsBare,
  access as alice,
  attachment,
  evidence,
  execution,
  failure,
  instance,
  ok,
  operation,
  type Principal,
} from './journal-support.ts'

// An invoke opens its execution only with every initial input admitted, all in the one opening (Agent SPEC 165).
type PrepareInput = Parameters<MessageHandoff<Principal>['prepare']>[0]
const reports = { stopped() {}, endedFailed() {}, waiting() {} }
const BUSY: Failure = { kind: 'busy' }
const inputOf = ({ request }: PrepareInput) =>
  request.reference.kind === 'input' ? request.reference.input : null

function opening(rejects: (input: PrepareInput) => boolean = () => false) {
  const assembly = createTestAgentDependencies<Principal>()
  adoptsBare(assembly.controls)
  const admits = createScriptedMessageHandoff<Principal>().port
  const handoff = assembly.controls.handoff
  handoff.prepare.always(async input => {
    const prepared = await admits.prepare(input)
    if ('failure' in prepared || !rejects(input)) return prepared
    const evidence = testEvidence('no')
    return succeed({
      ...prepared.ok,
      decision: { kind: 'rejected', reason: 'not for this agent', evidence },
    })
  })
  const opened: LoopJournalOpen<Principal>[] = []
  const journal = {
    openLoop: async (request: LoopJournalOpen<Principal>) => {
      opened.push(request)
      return fail(BUSY)
    },
  }
  const loops = {
    journal,
    definitions: {
      facts: async () => ({ ok: { definitions: { kind: 'any' }, modelKinds: { kind: 'any' } } }),
    },
    runs: {},
  } as never
  const created = createLoopRuntime({ ...assembly.dependencies, loops }, options(), reports)
  return { runtime: ok(created), opened, prepared: handoff.prepare.calls }
}

const invokeWith = (runtime: LoopRuntime<Principal>, initial: InitialInputs, id = 'exec-1') =>
  runtime.invoke({
    ...alice,
    execution: execution(id),
    operation: operation(`invoke-${id}`),
    initial,
    grant: null,
    attendance: 'attended',
    loop: OFFICIAL_LOOP.name,
  })

const THREE = [
  acceptedInput('input-a', 'first'),
  acceptedInput('input-b', 'second'),
  acceptedInput('input-c', 'third'),
] as const
const idle = { kind: 'idle', instance: instance() }

describe('the opening of a loop execution', () => {
  it('admits each initial input once, in order, and opens with all of them in the one opening', async () => {
    const { runtime, opened, prepared } = opening()
    expect(failure(await invokeWith(runtime, THREE))).toEqual(BUSY)
    expect(prepared.map(input => [input.kind, inputOf(input)])).toEqual(
      THREE.map(input => ['invoke', input.id]),
    )
    expect(opened).toHaveLength(1)
    expect(opened[0]?.originals.map(original => original.handoff.input)).toEqual(
      THREE.map(input => input.id),
    )
    const entries = opened[0]?.originals.map(({ entry }) =>
      entry.kind === 'invoke' ? entry.initial : null,
    )
    expect(entries).toEqual(THREE)
  })

  it('answers invalid for an input named twice: nothing opens and the slot stays idle', async () => {
    const { runtime, opened } = opening()
    const twice = acceptedInput('input-a', 'first')
    expect(failure(await invokeWith(runtime, [twice, twice]))).toEqual({
      kind: 'invalid',
      field: 'initial',
      reason: 'an input appears twice',
    })
    expect(opened).toEqual([])
    expect(runtime.state()).toEqual(idle)
  })

  it('answers invalid naming the one input message admission rejected, with its evidence: nothing opens', async () => {
    const second = THREE[1].id
    const { runtime, opened } = opening(input => inputOf(input) === second)
    expect(failure(await invokeWith(runtime, THREE))).toEqual({
      kind: 'invalid',
      field: 'value',
      reason: 'not for this agent',
      rejected: { input: second, evidence: testEvidence('no') },
    })
    expect(opened).toEqual([])
    expect(runtime.state()).toEqual(idle)
    expect(failure(await invokeWith(runtime, [acceptedInput('input-d')], 'exec-2'))).toEqual(BUSY)
    expect(opened.map(request => request.execution)).toEqual([execution('exec-2')])
  })
})

// One journal two runtimes share: it recognises the one opening and answers it with its attachment, under `owner`.
function sharedJournal(owner: AgentInstanceId) {
  const opened: LoopJournalOpen<Principal>[] = []
  const reads: Promise<Outcome<LoopRecordRead, Failure>>[] = []
  const answers: ((answer: Outcome<LoopRecordRead, Failure>) => void)[] = []
  const authority = {
    execution: execution(),
    executionAttachment: attachment(),
    instance: owner,
    generation: '1',
    source: evidence('attached'),
  }
  const journal = {
    openLoop: async (request: LoopJournalOpen<Principal>) => {
      opened.push(request)
      return succeed({ receipt: {}, authority })
    },
    // Each read waits until the test answers it: a drive that reads the record is one that advances.
    loadLoop: () => {
      const read = Promise.withResolvers<Outcome<LoopRecordRead, Failure>>()
      reads.push(read.promise)
      answers.push(read.resolve)
      return read.promise
    },
  }
  const loops = {
    journal,
    definitions: {
      facts: async () => ({ ok: { definitions: { kind: 'any' }, modelKinds: { kind: 'any' } } }),
    },
    runs: {},
  } as never
  const runtime = (of: AgentInstanceId) => {
    const assembly = createTestAgentDependencies<Principal>()
    adoptsBare(assembly.controls)
    const deps = { ...assembly.dependencies, loops }
    const creation = options({ reconciliationDelaysMs: [60_000] })
    const binding = { ...creation.binding, instance: of }
    return ok(createLoopRuntime(deps, { ...creation, binding }, reports))
  }
  const end = () => answers.forEach(answer => answer(fail({ kind: 'terminal' })))
  return { opened, reads, runtime, end }
}

const turns = async () => {
  for (let turn = 0; turn < 20; turn += 1) await new Promise(resolve => setImmediate(resolve))
}

describe('an opening the same instance asks again from a new runtime (Agent SPEC 109)', () => {
  it('a new runtime of the instance that opened the execution takes the opening back and drives it', async () => {
    const shared = sharedJournal(instance())
    const first = shared.runtime(instance())
    ok(await invokeWith(first, THREE))
    await turns()
    expect(shared.reads).toHaveLength(1)
    // The first runtime is gone before its drive read the record: a new one is asked the same.
    const restarted = shared.runtime(instance())
    try {
      ok(await invokeWith(restarted, THREE))
      await turns()
      expect(restarted.state()).toMatchObject({ kind: 'occupied', execution: execution() })
      expect(shared.reads).toHaveLength(2)
      expect(shared.opened.map(request => request.operation)).toEqual([
        operation('invoke-exec-1'),
        operation('invoke-exec-1'),
      ])
    } finally {
      shared.end()
    }
  })

  it('negative control: a runtime of another instance gets the handle and does not drive the execution', async () => {
    const shared = sharedJournal(instance())
    const other = shared.runtime(instance('instance-2'))
    try {
      ok(await invokeWith(other, THREE))
      await turns()
      expect(other.state()).toEqual({ kind: 'idle', instance: instance('instance-2') })
      expect(shared.reads).toHaveLength(0)
    } finally {
      shared.end()
    }
  })
})
