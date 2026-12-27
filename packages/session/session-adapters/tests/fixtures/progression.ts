import { decodeAgentExecutionId, decodeInputId, type Waiting } from '@omne-harness/agent-contract'
import type { SessionTransactionPort, StartAdoption } from '@omne-harness/session-contract'
import { creation, ordinaryInput, guard } from '@omne-harness/session-contract/testing'
import {
  scene,
  ok,
  operation,
  operationId,
  evidence,
  instance,
  openInput,
} from './common-journal.ts'
import { finishLoop, takeLoop } from './loop-writes.ts'
export type Scene = Awaited<ReturnType<typeof scene>>
type Port = SessionTransactionPort<string>
export async function handed(
  s: Scene,
  input: Readonly<{
    id: string
    receipt: import('@omne-harness/agent-contract').DurableEvidence
  }> = {
    id: s.initial.id,
    receipt: s.opened.receipt.evidence,
  },
) {
  return s.backend.transactions.commit({
    access: s.access,
    command: {
      kind: 'receive',
      input: {
        tenant: s.access.tenant,
        session: s.access.session,
        operation: operationId(input.id === s.initial.id ? 'handed' : `handed-${input.id}`),
        fact: {
          kind: 'input-handover',
          input: input.id as unknown as import('@omne-harness/session-contract').InputId,
          execution: s.execution,
          result: { kind: 'accepted', receipt: input.receipt },
        },
      },
    },
    guards: [],
  })
}
export async function accept(s: Scene, id: string) {
  const value = ordinaryInput(id)
  ok(
    await s.backend.transactions.commit({
      access: s.access,
      command: {
        kind: 'accept',
        input: {
          tenant: s.access.tenant,
          session: s.access.session,
          operation: operationId(`accept-${id}`),
          value,
        },
      },
      guards: [guard('evidence-bridge', 'ordinary-intake', value)],
    }),
  )
  return {
    id: ok(decodeInputId(id)),
    source: value.origin,
    content: value.message,
    priority: 'ordinary' as const,
  }
}
export async function take(s: Scene, name = 'take', waits: readonly Waiting[] = []) {
  return takeLoop(s, name, waits)
}
export async function cancel(s: Scene, name = 'cancel') {
  const snapshot = ok(await s.backend.transactions.readWork(s.access))
  if (snapshot.run.kind !== 'active') throw new Error('active Run expected')
  return s.backend.transactions.commit({
    access: s.access,
    command: {
      kind: 'control',
      input: {
        tenant: s.access.tenant,
        session: s.access.session,
        operation: operationId(name),
        intent: { kind: 'cancel-run', run: snapshot.run.run, urgency: 'force' },
      },
    },
    guards: [],
  })
}
/** The active Run fails without a word of its execution: what it began with waits again. */
export async function failRun({
  access,
  port,
}: Readonly<{ access: Scene['access']; port: Pick<Port, 'commit' | 'readWork'> }>) {
  const { run } = ok(await port.readWork(access))
  if (run.kind !== 'active') throw new Error('active Run expected')
  return ok(
    await port.commit({
      access,
      command: {
        kind: 'finishRun',
        input: {
          tenant: access.tenant,
          session: access.session,
          operation: operationId('fail'),
          run: run.run,
          expected: run.revision,
          bounded: { kind: 'uninterpretable', evidence: evidence('fail') },
        },
      },
      guards: [],
    }),
  )
}
export async function freeze(s: Scene) {
  return s.backend.transactions.commit({
    access: s.access,
    command: {
      kind: 'freeze',
      input: {
        tenant: s.access.tenant,
        session: s.access.session,
        operation: operationId('freeze'),
        verdict: { cause: 'tool-shape-lost', capability: 'probe', evidence: evidence('freeze') },
      },
    },
    guards: [],
  })
}
export async function start(s: Scene, name = 'second', residentAdoption?: StartAdoption) {
  const command = {
    kind: 'startRun' as const,
    input: {
      tenant: s.access.tenant,
      session: s.access.session,
      operation: operationId(`start-${name}`),
      entry: 'interactive' as const,
      candidate: creation().definition.candidate,
      instance: { owner: 'agent' as const, id: `instance-${name}` },
      ...(residentAdoption === undefined ? {} : { residentAdoption }),
    },
  }
  const result = await s.backend.transactions.commit({
    access: s.access,
    command,
    guards: [
      guard('evidence-bridge', 'login-entry', {
        session: s.access.session,
        operation: command.input.operation,
      }),
    ],
  })
  if ('failure' in result) return result
  const snapshot = ok(await s.backend.transactions.readWork(s.access))
  if (snapshot.run.kind !== 'active') throw new Error('active Run expected')
  const execution = ok(decodeAgentExecutionId(snapshot.run.execution.execution)),
    admitted = ok(
      await s.backend.transactions.readInput({ ...s.access, input: snapshot.run.initial[0] }),
    )
  const initial = {
    id: ok(decodeInputId(admitted.input)),
    content: admitted.message,
    source: admitted.origin,
    priority: 'ordinary' as const,
  }
  const input = openInput({
    access: s.access,
    execution,
    operation: operation(`open-${name}`),
    instance: instance(`instance-${name}`),
    grant: result.ok.receipt.source,
    initial,
  })
  const opened = ok(await s.view.loopJournal.openLoop(input))
  return { ok: { ...s, execution, input, opened, initial } }
}
/** Ends the execution complete, as the engine does once it took every input it holds. */
export async function end(s: Scene, name = 'end') {
  return finishLoop(s, name)
}
/** The result responsibilities the Journal holds for the execution: no execution read lists them. */
export function resultsOf(s: Pick<Scene, 'view' | 'execution'>) {
  const found = [...s.view.controls.records().values()].find(item => item.id === s.execution)
  if (found === undefined) throw new Error(`the Journal holds no execution ${s.execution}`)
  return structuredClone(found.results)
}
