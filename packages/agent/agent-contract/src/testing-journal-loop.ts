import assert from 'node:assert/strict'
import {
  decodeModelCallId,
  decodeModelOperationId,
  encodeModelInvocationRef,
} from '@omne-harness/model-contract'
import type { PendingCall } from './evaluation.ts'
import {
  decodeActionId,
  decodeConsumptionId,
  type Access,
  type AgentExecutionId,
} from './identity.ts'
import type { OriginalInputAcceptance } from './journal.ts'
import type { LoopJournalOpen } from './loop-journal.ts'
import type { ConformanceCase } from './testing-case.ts'
import {
  asked,
  commitAt,
  end,
  evidence,
  finishWrite,
  identity,
  input,
  MISSING_EXECUTION,
  newSubmit,
  nextCall,
  ok,
  operation,
  PROVIDER,
  query,
  read,
  refused,
  requireOtherAccess,
  take,
  type AgentJournalCoreFixture,
  type AgentJournalCoreOpened,
} from './testing-journal-helpers.ts'

type Opened<P> = AgentJournalCoreOpened<P>

/** Issues a main model call with its effect, as the engine does once the call passed its before-call point. */
async function issueModelCall<P>(opened: Opened<P>, name: string) {
  await take(opened)
  const call = identity(decodeModelCallId(`mcall_loop_${name}`), name)
  const action = identity(decodeActionId(`loop-${name}`), name)
  const pending: Extract<PendingCall, { kind: 'model' }> = {
    kind: 'model',
    purpose: 'main',
    action,
    consumption: identity(decodeConsumptionId(`loop-${name}`), name),
    position: { owner: 'agent', work: opened.execution, position: action, purpose: 'main' },
    fixed: evidence(`request/${name}`),
    reference: identity(
      encodeModelInvocationRef({
        tenant: opened.access.tenant,
        call,
        admission: identity(decodeModelOperationId(`mop_loop_${name}`), name),
      }),
      'reference',
    ),
  }
  const record = await read(opened)
  const at = nextCall(record)
  const target = { kind: 'model', action } as const
  const point = { call: at, point: 'before_model_call', action: null } as const
  await ok(
    opened.journal.appendLoop(
      commitAt(opened, record, `issue-${name}`, opened.authority, {
        append: [
          { kind: 'asked', call: at, target, request: null },
          { kind: 'agent-pass', ...point, chain: [] },
          { kind: 'agent-passed', ...point, outcome: 'go', effect: null },
          { kind: 'issued', call: at, target },
        ],
        effects: [{ action, pending, authority: opened.authority }],
      }),
    ),
    'the model call issued with its effect',
  )
  return { call, pending }
}

function foreignOpen<P>(opened: Opened<P>, other: Access<P>): LoopJournalOpen<P> {
  const entryOperation = operation('foreign-open')
  const value = input('foreign')
  const runtime = {
    instance: opened.authority.instance,
    scope: evidence('foreign/scope'),
    definition: PROVIDER,
    grant: null,
  }
  const entry = {
    kind: 'invoke',
    operation: entryOperation,
    execution: opened.execution,
    initial: value,
  } as const
  const handoff = {
    kind: 'input',
    execution: opened.execution,
    entry: entryOperation,
    input: value.id,
  } as const
  const original: OriginalInputAcceptance = {
    entry,
    handoff,
    outcome: {
      request: {
        kind: 'input',
        reference: handoff,
        entry,
        source: { kind: 'external-input', input: value.id },
      },
      origin: { kind: 'invoke', ...runtime },
      provider: PROVIDER,
      qualification: evidence('foreign/qualification'),
      record: evidence('foreign/record'),
      decision: {
        kind: 'prepared',
        message: value.content,
        admission: evidence('foreign/admission'),
      },
    },
  }
  return {
    ...other,
    execution: opened.execution,
    operation: entryOperation,
    originals: [original],
    runtime,
    adoption: { name: 'suite', version: 'suite-1', attendance: 'attended', closing: 'custody' },
  }
}

export function loopRecordCases<P>(
  fixture: AgentJournalCoreFixture<P>,
): readonly ConformanceCase[] {
  return [
    {
      name: 'a Model control records the invocation of the issued call it targets at acceptance',
      run: async () => {
        const opened = await fixture.open('loop-model-control')
        const { call, pending } = await issueModelCall(opened, 'control')
        const control = {
          ...opened.access,
          execution: opened.execution,
          operation: operation('interrupt'),
          command: { kind: 'interrupt-model' as const, call, reason: evidence('reason/interrupt') },
        }
        await ok(opened.journal.control(control), 'the Model control')
        const record = (await read(opened)).controls.find(
          item => item.operation === control.operation,
        )
        assert.ok(record !== undefined, 'the control is listed')
        assert.deepEqual(
          record.modelInvocation,
          pending.reference,
          'the record names the invocation of the call it stops',
        )
      },
    },
    {
      name: "another tenant's openLoop, appendLoop and loadLoop are denied, appendLoop and loadLoop with the method as the action for an existing and a missing execution alike, and write nothing",
      run: async () => {
        const opened = await fixture.open('loop-foreign')
        const other = await requireOtherAccess(opened)
        if (other === undefined) return
        const { journal } = opened
        await take(opened)
        const before = await read(opened)
        const write = commitAt(opened, before, 'foreign-append', opened.authority, {
          append: [asked(nextCall(before), 'foreign-append')],
        })
        opened.faultNext?.('appendLoop', 'pending')
        const append = (execution: AgentExecutionId) =>
          journal.appendLoop({ ...write, ...other, execution })
        const load = (execution: AgentExecutionId) => journal.loadLoop({ ...other, execution })
        const answers = {
          appendLoop: [await append(opened.execution), await append(MISSING_EXECUTION)],
          loadLoop: [await load(opened.execution), await load(MISSING_EXECUTION)],
        }
        const deniedAs = (action: string) => ({ failure: { kind: 'denied', action } })
        assert.deepEqual(
          answers,
          {
            appendLoop: [deniedAs('appendLoop'), deniedAs('appendLoop')],
            loadLoop: [deniedAs('loadLoop'), deniedAs('loadLoop')],
          },
          "another tenant's append and load are denied with the method as the action, for an existing and a missing execution alike",
        )
        // The open may meet the Session's input admission first, which names its own qualification.
        const open = await journal.openLoop(foreignOpen(opened, other))
        assert.equal(
          'failure' in open && open.failure.kind,
          'denied',
          "another tenant's open is denied",
        )
        assert.deepEqual(await read(opened), before, 'another tenant wrote nothing')
        for (const name of ['foreign-append', 'foreign-open'])
          assert.equal(
            (await query(opened, operation(name))).kind,
            'unknown',
            `another tenant left no record of ${name}`,
          )
      },
    },
    {
      name: 'Session refuses a complete end while it holds an input the execution has not taken: the end answers changed and writes nothing; once the input is handed over and taken the end stands',
      run: async () => {
        const opened = await fixture.open('loop-end-untaken')
        const { journal } = opened
        await take(opened)
        const held = await opened.acceptInput('2')
        const before = await read(opened)
        await refused(
          journal.appendLoop(finishWrite(opened, before, 'early-end')),
          'changed',
          'a complete end while Session holds an input',
        )
        assert.deepEqual(await read(opened), before, 'the refusal wrote nothing')
        await ok(journal.submit(newSubmit(opened, 'submit-2', held)), 'the input handed over')
        await end(opened)
        assert.equal((await read(opened)).state.kind, 'ended')
      },
    },
  ]
}
