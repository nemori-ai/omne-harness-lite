import { decodeEntry } from '../src/entries.ts'
import { digestOf } from '../src/operations.ts'
import { inputsToDeliver, type InputId } from '@omne-harness/session-contract'
import type {
  SessionCommand,
  MutationName,
  Participation,
  SessionAccess,
  SessionLogObservation,
  SessionOperationId,
} from '@omne-harness/session-contract'
import {
  type MemorySessionTransactionOptions,
  createMemorySessionTransactions,
  createPolicySessionAccessCheck,
  memoryAccess,
  guard,
  succeeded,
  creation,
  operationId,
  ordinaryInput,
  evidence,
  createMemoryInitializationSource,
  createMemorySessionHistorySource,
} from '@omne-harness/session-contract/testing'
import { initializationGuards } from './initialization-fixture.ts'

type Shared = Readonly<{
  access: SessionAccess<string>
  initialization: ReturnType<typeof createMemoryInitializationSource>
  history: ReturnType<typeof createMemorySessionHistorySource>
  port: ReturnType<typeof createMemorySessionTransactions<string>>
}>

/** One session of a provider; `shared` puts a second session on the provider of another scene. */
export function scene(
  extra: Partial<MemorySessionTransactionOptions<string>> = {},
  shared?: Shared,
) {
  const access = shared?.access ?? memoryAccess('tester')
  const initialization = shared?.initialization ?? createMemoryInitializationSource()
  const history = shared?.history ?? extra.history ?? createMemorySessionHistorySource()
  const accessCheck = createPolicySessionAccessCheck<string>(() => ({
    kind: 'allowed',
    evidence: evidence('access'),
  }))
  const port =
    shared?.port ??
    createMemorySessionTransactions<string>({
      initialization,
      history,
      accessCheck,
      ...extra,
    })
  const base = { tenant: access.tenant, session: access.session }
  const commit = async <K extends MutationName>(
    command: Extract<SessionCommand, { kind: K }> & { kind: K },
  ) => {
    const guards = [guard('login', 'login-entry', 'present')]
    const complete: SessionCommand = command
    if (
      complete.kind === 'receive' &&
      complete.input.fact.kind === 'input-handover' &&
      complete.input.fact.result.kind === 'accepted'
    ) {
      const snapshot = succeeded(await port.readWork(access), 'admission snapshot')
      const fact = complete.input.fact
      if (fact.result.kind !== 'accepted') throw new Error('accepted fixture')
      const receipt = fact.result.receipt
      const run = snapshot.run
      if (
        run.kind === 'active' &&
        run.advance !== null &&
        run.execution.execution === fact.execution
      ) {
        const entries = port.controls.entriesOf(access.tenant, access.session)
        const original = history.read(snapshot, entries, {
          kind: 'selected',
          inputs: [fact.input],
        }).index
        const attempt = original.attempts.find(item => item.attempt === run.advance?.attempt)
        const start = entries.find(row => {
          const value = decodeEntry(row)
          return 'ok' in value && value.ok.kind === 'run.started' && value.ok.run === run.run
        })
        if (attempt === undefined || start === undefined)
          throw new Error('fixture requires original SE13/SE15')
        const started = {
          owner: '@omne-harness/session-contract',
          record: start.id,
          revision: start.revision,
          digest: `sha256:${digestOf(start)}`,
        }
        const directory = original.inputs.find(item => item.input === fact.input)
        if (!directory?.members.some(item => item.operation === complete.input.operation)) {
          history.admit(base, fact.input, {
            ordinal: directory?.count ?? '0',
            run: run.run,
            execution: fact.execution,
            operation: complete.input.operation,
            accepted: receipt,
            attempt: attempt.attempt,
            runStarted: started,
            attemptStarted: attempt.started,
            attachment: 'fixture-original-attachment',
            grant: evidence('fixture-original-grant'),
          })
          if (!original.executions.some(item => item.execution === fact.execution))
            history.observe({
              ...base,
              run: run.run,
              execution: fact.execution,
              sequence: null,
              revision: '1',
              source: receipt,
              executionEvidence: receipt,
              consequences: [],
            })
        }
      }
    }
    if (complete.kind === 'create' || complete.kind === 'completeInitialization') {
      const previous = await port.readWork(access)
      const fixture = initializationGuards(complete, 'ok' in previous ? previous.ok : null)[0]
      if (fixture === undefined) throw new Error('missing initialization fixture')
      initialization.controls.register(complete, fixture)
      guards.push(
        ...succeeded(await initialization.prepare(complete), 'initialization preparation'),
      )
    }
    return port.commit<K>({ access, command, guards })
  }
  const read = async () => succeeded(await port.readWork(access), 'read')
  const create = async (value = creation()) =>
    succeeded(
      await commit({
        kind: 'create',
        input: { ...base, operation: operationId('create'), creation: value },
      }),
      'create',
    )
  const accept = async (name: string) =>
    succeeded(
      await commit({
        kind: 'accept',
        input: { ...base, operation: operationId(`accept-${name}`), value: ordinaryInput(name) },
      }),
      'accept',
    )
  const start = async (name = 'start') =>
    succeeded(
      await port.commit({
        access,
        command: {
          kind: 'startRun',
          input: {
            ...base,
            operation: operationId(name),
            entry: 'interactive',
            candidate: creation().definition.candidate,
            instance: { owner: 'agent', id: name },
          },
        },
        guards: [guard('login', 'login-entry', 'present')],
      }),
      'start',
    )
  /** The Run after one that was stopped: what that one began with ended with it, so the person says something else. */
  const successor = async () => {
    await accept('next')
    return start('successor')
  }
  const active = async () => {
    const snapshot = await read()
    if (snapshot.run.kind !== 'active' || snapshot.run.advance === null)
      throw new Error('expected active Run')
    return { snapshot, run: snapshot.run, advance: snapshot.run.advance }
  }
  const control = async (kind: 'archive' | 'unarchive', name: string = kind) =>
    succeeded(
      await commit({
        kind: 'control',
        input: { ...base, operation: operationId(name), intent: { kind } },
      }),
      kind,
    )
  return {
    /** Another session on the same provider, in the same tenant unless an access is given. */
    peer: (session: string, other: SessionAccess<string> = memoryAccess('tester', session)) =>
      scene({}, { access: other, initialization, history, port }),
    access,
    base,
    port,
    history,
    project: async (observation: SessionLogObservation, operation: SessionOperationId) => {
      const snapshot = await read()
      const reference = snapshot.executions?.find(
        item => item.execution.execution === observation.execution,
      )?.execution
      const head =
        observation.executionEvidence ??
        (reference?.revision === observation.revision ? reference.evidence : null) ??
        observation.source
      const original = { ...observation, executionEvidence: head }
      history.observe(original)
      return port.controls.project(original, operation)
    },
    initialization,
    commit,
    read,
    /** One call by its consumption, in the snapshot or after it left. */
    call: (consumption: string) => port.controls.callOf(access.tenant, access.session, consumption),
    create,
    accept,
    start,
    successor,
    active,
    control,
  }
}

export async function open(extra: Partial<MemorySessionTransactionOptions<string>> = {}) {
  const s = scene(extra)
  await s.create()
  await s.accept('first')
  await s.start()
  return s
}
export const participation = (execution: string, joint: Participation['joint']): Participation => ({
  execution,
  operation: `agent-${joint}`,
  joint,
  written: '2',
  handover: evidence(joint),
})

/** The step that takes inputs delivers those the model was not shown, in its own commit; the take is told after it. */
export async function deliverTaken(
  s: ReturnType<typeof scene>,
  name: string,
  inputs: readonly string[],
  written = '0',
): Promise<void> {
  const unseen = inputsToDeliver(await s.read(), inputs as readonly InputId[])
  if (unseen.length === 0) return
  const { run } = await s.active()
  succeeded(
    await s.commit({
      kind: 'recordMessage',
      input: {
        ...s.base,
        operation: operationId(`deliver-${run.run}-${name}`),
        participation: {
          execution: run.execution.execution,
          operation: `agent-deliver-${name}`,
          joint: 'delivered',
          written,
          handover: evidence(`agent/step/${name}`),
        },
        value: {
          inputs: unseen,
          source: evidence(`agent/step/${name}`),
          admission: evidence(`agent/step/${name}`),
        },
      },
    }),
    'deliver',
  )
}
