import type {
  HandoffBaton,
  InputId,
  InputSourceDeclaration,
  IntakeSubject,
  RoutedInput,
  RunId,
  SessionCreation,
  SessionId,
  SessionLogConsequence,
  SessionOperationId,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  CONTINUITY_HANDOFF_PURPOSE,
  forwardOperation,
  inputSourceName,
  lineOf,
  sourceRequestIdentities,
  takeBackOf,
} from '@omne-harness/session-contract'
import {
  TESTING_SOURCES,
  TESTING_SYSTEM_COMPONENT,
  createMemorySessionHistorySource,
  createPolicySessionAccessCheck,
  creation,
  evidence,
  inputId,
  memoryAccess,
  operationId,
  ordinaryInput,
  succeeded,
  testingInputSources,
} from '@omne-harness/session-contract/testing'
import {
  handoffTaskOf,
  settlementOf,
  type HandoffTask,
  type Undelivered,
} from './handoff-adapter.ts'
import { quickHistory } from './history-fixture.ts'
import { participation, scene } from './scene.ts'

export type Scene = ReturnType<typeof scene>
export type Ordinary = Extract<RoutedInput, { kind: 'ordinary' }>

export const BATON: HandoffBaton = {
  text: '[OMNE_CONTINUITY_BATON_V1]\n[OMNE_WZ_SPINE_V3]\nledger',
  archive: 'ses_origin',
  originChain: ['ses_root'],
  diagnostic: 'hot-state-saturation(D=0.244,k=14)',
}

const PLUGIN: InputSourceDeclaration = {
  name: inputSourceName('notes.inbox'),
  label: 'Notes',
  accepts: { subject: 'member' },
  wake: 'always',
}
const MEMBER: IntakeSubject = { kind: 'member' }
const SYSTEM: IntakeSubject = { kind: 'system', component: TESTING_SYSTEM_COMPONENT }

/** Who sends an input: a person in the session, a plugin as that person, or a part of the system. */
export type Sender = 'person' | 'plugin' | 'system'

export function valueFrom(sender: Sender, input: InputId): Ordinary {
  const value = ordinaryInput(input)
  if (sender === 'person') return value
  if (sender === 'plugin')
    return { ...value, source: PLUGIN.name, origin: evidence(`plugin/${input}`) }
  const message = { ...value.message, role: 'system_reminder' } as Ordinary['message']
  return { ...value, source: TESTING_SOURCES.system, message, origin: evidence(`system/${input}`) }
}

/** Sessions of one tenant on one provider, where the subject and the sources of each admission are known. */
export function world() {
  let subject = MEMBER
  const official = testingInputSources()
  const first = scene({
    history: quickHistory(createMemorySessionHistorySource()),
    accessCheck: createPolicySessionAccessCheck<string>(() => ({
      kind: 'allowed',
      evidence: evidence('access'),
      subject,
    })),
    subjects: 'strict',
    sources: {
      lookup: (name, tenant) =>
        name === PLUGIN.name
          ? { kind: 'registered', declaration: PLUGIN }
          : official.lookup(name, tenant),
      official: name => official.official(name),
    },
  })
  const scenes = new Map<string, Scene>([[first.access.session, first]])
  const at = (session: string): Scene => {
    const known = scenes.get(session) ?? first.peer(session, memoryAccess('tester', session))
    scenes.set(session, known)
    return known
  }
  const as = async <T>(sender: Sender, act: () => Promise<T>): Promise<T> => {
    subject = sender === 'system' ? SYSTEM : MEMBER
    try {
      return await act()
    } finally {
      subject = MEMBER
    }
  }
  const accept = (
    s: Scene,
    sender: Sender,
    operation: SessionOperationId,
    value: Ordinary,
    more: object = {},
  ) =>
    as(sender, () => s.commit({ kind: 'accept', input: { ...s.base, operation, value, ...more } }))
  return {
    first,
    at,
    as,
    /** The request of a sender, as the identities of the session it goes to make it. */
    async send(session: string, sender: Sender, name: string, more: Partial<Ordinary> = {}) {
      const s = at(session)
      const ids = identitiesOf(s, name)
      return accept(s, sender, ids.accept, { ...valueFrom(sender, ids.input), ...more })
    },
    /** The words of a person that choose the loop of the session, as a call that comes in does. */
    async call(session: string, name: string, loop: string) {
      const s = at(session)
      const ids = identitiesOf(s, name)
      const reselect = { loop, authorization: evidence(loop) }
      return accept(s, 'person', ids.accept, valueFrom('person', ids.input), { reselect })
    },
    async urgent(session: string, name: string, run: RunId) {
      const s = at(session)
      const ids = identitiesOf(s, name)
      const urgent = valueFrom('person', ids.input)
      const decision = evidence('urgent')
      const input = { ...s.base, operation: ids.accept, run, urgent, decision }
      return s.commit({ kind: 'interrupt', input })
    },
    async takeBack(session: string, input: InputId) {
      const s = at(session)
      const operation = takeBackOf(s.base.tenant, s.base.session, input)
      return s.commit({ kind: 'takeBackInput', input: { ...s.base, operation, input } })
    },
    /** An input of the session that handed off, into one that continues it. */
    forward: (
      session: SessionId,
      sender: Sender,
      input: InputId,
      value: Ordinary = valueFrom(sender, input),
    ) => accept(at(session), sender, forwardOperation(session, input), value),
  }
}

const identitiesOf = ({ base: { tenant, session } }: Scene, request: string) =>
  sourceRequestIdentities({ tenant, source: TESTING_SOURCES.system, request, session })

/** The identity the input of a request has in the session it was sent to. */
export const inputOf = (s: Scene, name: string): InputId => identitiesOf(s, name).input

export const begin = async (s: Scene, made: SessionCreation = creation()): Promise<Scene> => {
  await s.create(made)
  await s.accept('first')
  await s.start()
  return s
}

export async function handOff(s: Scene, name = 'handoff') {
  const { run } = await s.active()
  return s.commit({
    kind: 'endCompaction',
    input: {
      ...s.base,
      operation: operationId(name),
      participation: participation(run.execution.execution, 'processed'),
      ended: { ending: 'handoff-advised', calledFor: 'budget', reason: 'sensor', baton: BATON },
      completion: evidence(`${name}/completion`),
    },
  })
}

export const taskOf = (snapshot: WorkSnapshot): HandoffTask => {
  const task = handoffTaskOf(snapshot)
  if (task === undefined) throw new Error('expected a handoff task')
  return task
}

export async function interpret(
  s: Scene,
  sequence: string,
  consequences: readonly SessionLogConsequence[],
) {
  const { run } = await s.active()
  return succeeded(
    await s.project(
      {
        ...s.base,
        run: run.run,
        execution: run.execution.execution,
        sequence,
        revision: String(Number(sequence) + 1),
        source: evidence(`event/${run.run}/${sequence}`),
        consequences: [...consequences],
      },
      operationId(`interpret-${run.run}-${sequence}`),
    ),
    `interpret ${sequence}`,
  )
}

export const take = (s: Scene, sequence: string, inputs: readonly InputId[]) =>
  interpret(s, sequence, [
    {
      kind: 'input-taken',
      batch: {
        id: `batch-${sequence}` as never,
        ordered: inputs,
        watermark: evidence(`watermark/${sequence}`),
      },
    },
  ])

export async function end(
  s: Scene,
  sequence: string,
  outcome: 'completed' | 'failed' | 'cancelled',
) {
  await interpret(s, sequence, [
    { kind: 'ended', outcome, cause: null, disposition: evidence(outcome), end: null },
  ])
  return s.read()
}

export async function handIn(s: Scene, input: InputId) {
  const { run } = await s.active()
  return succeeded(
    await s.commit({
      kind: 'receive',
      input: {
        ...s.base,
        operation: operationId(`hand-${input}-${run.run}`),
        fact: {
          kind: 'input-handover',
          execution: run.execution.execution,
          input,
          result: { kind: 'accepted', receipt: evidence(`accepted/${input}`) },
        },
      },
    }),
    `hand over ${input}`,
  )
}

/** The creation of the session that goes on, as its origin froze it. */
export function continuation(origin: WorkSnapshot, more: Partial<SessionCreation> = {}) {
  const { relation, session } = origin
  const before = relation?.kind === 'handoff' ? (relation.chain ?? [relation.origin]) : []
  return creation({
    ...taskOf(origin).carried,
    purpose: CONTINUITY_HANDOFF_PURPOSE,
    line: lineOf(origin),
    relation: {
      kind: 'handoff',
      origin: session,
      basis: evidence('basis'),
      chain: [...before, session],
    },
    ...more,
  })
}

export const createOf = (s: Scene, made: SessionCreation) =>
  s.commit({
    kind: 'create',
    input: { ...s.base, operation: operationId(`create-${s.base.session}`), creation: made },
  })

export const settle = (s: Scene, task: HandoffTask, undelivered: readonly Undelivered[] = []) =>
  s.commit({
    kind: 'receive',
    input: {
      ...s.base,
      operation: operationId('settle'),
      fact: settlementOf(task, evidence('settle/source'), undelivered),
    },
  })

export const FIRST = inputId('first')
