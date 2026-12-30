// covers: PD-agent-progression S1, PD-agent-progression S2
// Stage 1 of J-AG02 on the engine and the official loop `default`, over the real session log on SQLite.
// The process exit is a whole process closed and a new one opened on the same storage root; Session and Run
// integration is outside stage 1. The assertions come from the scenario table and the Agent SPEC, not the record.
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  decodeAgentExecutionId,
  decodeAgentOperationId,
  decodeInputId,
  type Adoption,
  type AgentExecutionId,
  type AgentLoopJournal,
  type AgentRuntime,
  type DurableEvidence,
  type ExtensionInput,
  type HandoffOutcome,
  type LoopExtensionDeclaration,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import {
  agentExecutionRecoveryKey,
  agentInstanceProvisionKey,
  agentInstancesKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { createScriptedMessageHandoff } from '@omne-harness/agent/testing'
import type { ModelRuntime } from '@omne-harness/model-contract'
import { succeed } from '@omne-harness/operation-result'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { decodeSessionSlotRef } from '@omne-harness/session-adapters'
import { sessionScopeEvidence } from '@omne-harness/session-adapters/cordis'
import {
  deriveDriveOperation,
  deriveSessionOperation,
  type AgentInstanceRef,
  type InitialBatch,
  type InputId,
  type RunId,
} from '@omne-harness/session-contract'
import {
  appendedTo,
  entriesOf,
  loopJournal,
  openOfficial,
  recordUntilSettled,
} from '../tests/line-through/loop-world.ts'
import {
  evidenceOf,
  hostService,
  replyText,
  type ModelScript,
  type W2Options,
  type W2World,
} from '../tests/line-through/w2-world.ts'
import { intakeAccess, ok, TENANT, textOf } from '../tests/line-through/world.ts'

const INPUT = 'what did we decide?'
const REPLY = 'you chose the blue plan'
/** What the Model answers any call after its first: a call sent again shows up as this text. */
const AGAIN = 'a reply to a call sent again'

type Commit = Parameters<AgentLoopJournal<unknown>['appendLoop']>[0]
const never = <T>() => new Promise<T>(() => undefined)

async function newRoot(): Promise<string> {
  return realpath(await mkdtemp(join(tmpdir(), 'pd-agent-progression-')))
}

/** The Model as a service that outlives the agent processes: what it took, what it was asked, what it was acknowledged. */
type Model = {
  taken: number
  /** For each call the Model took, the texts of the user messages in its request. */
  userTexts: string[][]
  worlds: W2World[]
}

const newModel = (): Model => ({ taken: 0, userTexts: [], worlds: [] })

function replies(model: Model): ModelScript {
  return () => {
    model.taken += 1
    return {
      parts: [replyText(`reply-${model.taken}`, model.taken === 1 ? REPLY : AGAIN)],
      reason: 'stop',
    }
  }
}

function userTextsOf(request: unknown): string[] {
  const messages = (request as { messages?: readonly { role: string; blocks: unknown[] }[] })
    .messages
  return (messages ?? [])
    .filter(message => message.role === 'user')
    .flatMap(message => message.blocks.map(block => (block as { text?: string }).text ?? ''))
}

function counted(model: Model, held: () => boolean): W2Options['wrapModels'] {
  return (models: ModelRuntime<unknown>) => ({
    ...models,
    calls: {
      ...models.calls,
      async admit(input) {
        if (held()) return never()
        const answer = await models.calls.admit(input)
        if ('ok' in answer && !answer.ok.recovered) model.userTexts.push(userTextsOf(input.request))
        return answer
      },
    },
  })
}

/** One agent process: the host, the engine, Session and its log, all on `root`. */
async function openProcess(
  root: string,
  model: Model,
  extra: Readonly<{
    held?: () => boolean
    gone?: string
    enabledExtensions?: W2Options['enabledExtensions']
    handoff?: W2Options['handoff']
  }> = {},
): Promise<W2World> {
  const w = await openOfficial([], {
    ...(extra.handoff === undefined ? {} : { handoff: extra.handoff }),
    model: replies(model),
    wrapModels: counted(model, extra.held ?? (() => false)),
    tool: () => ({ content: [replyText('tool', 'no tool is asked for')] }),
    earlier: 'session',
    root,
    ...(extra.enabledExtensions === undefined
      ? {}
      : { enabledExtensions: extra.enabledExtensions }),
    ...(extra.gone === undefined
      ? {}
      : {
          lostContact: (instance: string) =>
            instance === extra.gone ? evidenceOf('acceptance/process-exited') : null,
          deployedTenants: [TENANT],
        }),
  })
  model.worlds.push(w)
  return w
}

/** The scope the session's history is read under is held again in a new process, as creating the session held it. */
async function holdSessionScopes(w: W2World): Promise<void> {
  const work = ok(await w.probe.readWork(intakeAccess))
  for (const binding of work.contextScopes ?? []) {
    const scope = decodeScopeRef({ ref: binding.scope })
    if ('failure' in scope) throw new Error('the context scope of the session is not a scope ref')
    await w.holdScope(scope.ok)
  }
}

async function instanceOf(w: W2World, execution: AgentExecutionId): Promise<string> {
  const recovery = w.ctx.get(agentExecutionRecoveryKey)
  if (recovery === undefined) throw new Error('no execution recovery is assembled')
  const status = ok(await recovery.status({ ...w.agentAccess, execution }))
  if (status.executionAttachment === null) throw new Error('the execution has no attachment')
  return status.executionAttachment.instance
}

async function textsOf(w: W2World, role: 'user' | 'assistant'): Promise<string[]> {
  return (await w.modelView())
    .filter(message => message.role === role)
    .flatMap(message =>
      message.blocks.flatMap(block => (block.kind === 'text' ? [block.text] : [])),
    )
}

async function runOf(w: W2World): Promise<string> {
  const { run } = ok(await w.probe.readWork(intakeAccess))
  if (run.kind !== 'terminal') throw new Error(`the Run is ${run.kind}`)
  return String(run.terminal.run)
}

const acknowledgements = (model: Model) => model.worlds.flatMap(w => w.pusher.acknowledgements())

const issuedModelCalls = (entries: readonly LoopRecordEntry[]) =>
  entries.filter(entry => entry.kind === 'issued' && entry.target.kind === 'model')

type Exit = Readonly<{
  /** Where the executor is when it exits. */
  where: string
  /** The commit after which the executor writes nothing more. */
  after: (commit: Commit) => boolean
  /** Whether the Model takes the call the executor hands it after the exit point. */
  modelTakes: boolean
  /** Whether the original call was taken by the Model, so the record keeps it and nothing is voided. */
  original: 'kept' | 'never-taken'
  /** At the exit: whether the request was fixed (the call issued) and whether the reply was already a message. */
  fixed: boolean
  message: boolean
}>

const passedBeforeModelCall = (commit: Commit) =>
  commit.append.some(entry => entry.kind === 'agent-passed' && entry.point === 'before_model_call')
const issuesModelCall = (commit: Commit) =>
  commit.append.some(entry => entry.kind === 'issued' && entry.target.kind === 'model')

const EXITS: readonly Exit[] = [
  {
    where: 'before the request is fixed (before_model_call passed, nothing issued)',
    after: passedBeforeModelCall,
    modelTakes: false,
    original: 'kept',
    fixed: false,
    message: false,
  },
  {
    where: 'after the request is fixed and before the Model took it',
    after: issuesModelCall,
    modelTakes: false,
    original: 'never-taken',
    fixed: true,
    message: false,
  },
  {
    where: 'while the original call is in flight',
    after: issuesModelCall,
    modelTakes: true,
    original: 'kept',
    fixed: true,
    message: false,
  },
  {
    where: 'after the reply was admitted as a message',
    after: commit => commit.events.some(event => event.kind === 'message'),
    modelTakes: false,
    original: 'kept',
    fixed: true,
    message: true,
  },
  {
    where: 'after the reply was processed',
    after: commit => commit.caller.kind === 'processed',
    modelTakes: false,
    original: 'kept',
    fixed: true,
    message: true,
  },
]

describe('PD-agent-progression S1: a complete plain reply, the executor exiting and its work taken up', () => {
  it.each(EXITS)(
    'exits $where: the input unchanged, the original call sent once, one message, the round completed',
    async exit => {
      const root = await newRoot()
      const model = newModel()
      const exited = { gone: false, held: 0, taken: -1 }
      const landed: LoopRecordEntry[] = []
      try {
        const first = await openProcess(root, model, {
          held: () => {
            if (!exited.gone || exit.modelTakes) return false
            exited.held += 1
            return true
          },
        })
        const journal = loopJournal(first) as {
          appendLoop: AgentLoopJournal<unknown>['appendLoop']
        }
        const append = journal.appendLoop.bind(journal)
        journal.appendLoop = async input => {
          if (exited.gone) return never()
          const answer = await append(input)
          if ('ok' in answer) {
            landed.push(...input.append)
            if (exit.after(input)) {
              exited.gone = true
              exited.taken = model.taken
            }
          }
          return answer
        }
        await first.createSession('pd-agent-progression-s1')
        await first.accept('in-1', INPUT)
        await first.until(() => {
          if (!exited.gone) return false
          if (exit.original === 'never-taken') return exited.held > 0
          if (exit.modelTakes) return first.receivedEntries.length === 1
          return true
        }, 30_000)
        // Where the executor exited: the request fixed or not, the call with the Model or not, the reply a message or not.
        expect(issuedModelCalls(landed)).toHaveLength(exit.fixed ? 1 : 0)
        expect(await textsOf(first, 'assistant')).toEqual(exit.message ? [REPLY] : [])
        if (exit.modelTakes)
          expect({ atExit: exited.taken, atClose: model.taken }).toEqual({ atExit: 0, atClose: 1 })
        expect(first.endedRuns()).toEqual([])
        const execution = await first.execution()
        const gone = await instanceOf(first, execution)
        await first.close()

        const next = await openProcess(root, model, { gone })
        const resumed = appendedTo(next)
        await holdSessionScopes(next)
        await next.until(() => next.endedRuns().length === 1, 60_000)
        const { settled } = await recordUntilSettled(next, execution, 15_000)
        const entries = [...landed, ...resumed]

        // The round went to completion once: one terminal, completed, nothing left owed by the execution.
        expect(next.endedRuns().map(run => run.outcome)).toEqual(['completed'])
        expect(await next.logOf(['run.terminal'])).toHaveLength(1)
        expect(entries.filter(entry => entry.kind === 'finished')).toEqual([
          { kind: 'finished', outcome: { kind: 'complete' }, standing: expect.any(Object) },
        ])
        expect(settled).toBe(true)
        // The input is unchanged: taken once, and what the Model was asked carries it as it was given.
        expect(await next.batchesTaken(await runOf(next))).toHaveLength(1)
        expect(await textsOf(next, 'user')).toEqual([INPUT])
        expect(model.userTexts).toEqual([[INPUT]])
        // The original call is not sent again: the Model took one call in all, and its reply is the one message.
        expect(model.taken).toBe(1)
        expect(await textsOf(next, 'assistant')).toEqual([REPLY])
        expect(acknowledgements(model)).toHaveLength(1)
        // The empty action batch: no tool is asked for.
        expect(first.tools.invoke.calls).toHaveLength(0)
        expect(next.tools.invoke.calls).toHaveLength(0)
        // Agent SPEC 接手: an intent the Model never took is voided and sent again once; a taken call is kept.
        const voided = entries.filter(entry => entry.kind === 'voided')
        if (exit.original === 'kept') {
          expect(voided).toEqual([])
          expect(issuedModelCalls(entries)).toHaveLength(1)
        } else {
          expect(voided).toEqual([expect.objectContaining({ cause: 'not-accepted' })])
          expect(issuedModelCalls(entries)).toHaveLength(2)
        }
      } finally {
        for (const w of model.worlds.splice(0)) await w.close()
        await rm(root, { recursive: true, force: true })
      }
    },
    150_000,
  )
})

const BASIS = {
  owner: 'acceptance',
  record: 'enabled',
  revision: '1',
  digest: 'acceptance:enabled',
}
const REGISTERED = 'registered-observer'
const OWED = 'owed-observer'
const observer = (name: string): LoopExtensionDeclaration => ({
  name,
  position: 'after_terminal',
  power: 'observe',
  implementation: { kind: 'builtin', builtinName: name },
})
const versionOf = (name: string) => ({
  owner: 'acceptance',
  name,
  revision: '1',
  digest: `acceptance:${name}`,
})
const observersAtEnd: W2Options['enabledExtensions'] = {
  async read(input) {
    const members =
      input.position === 'after_terminal'
        ? [REGISTERED, OWED].map(name => ({
            declaration: observer(name),
            implementation: versionOf(name),
          }))
        : []
    return succeed({ members, basis: BASIS })
  },
}

type Observed = Readonly<{ process: number; execution: string; name: string }>

/** The observers of the end: each call is kept; the owed one concludes when `owed` lets it. */
function seatObservers(
  w: W2World,
  process: number,
  observed: Observed[],
  owed: () => Promise<unknown>,
): void {
  w.extensions.always(async ({ passage }) => {
    const { name } = passage.declaration
    return succeed({
      implementation: versionOf(name),
      invoke: async (input: ExtensionInput) => {
        observed.push({ process, execution: String(input.execution), name })
        if (name === OWED) await owed()
        return { kind: 'output' as const, value: { kind: 'observed' } }
      },
    })
  })
}

const membersOfEnd = (entries: readonly LoopRecordEntry[]) =>
  entries.flatMap(entry =>
    entry.kind === 'agent-member' && entry.point === 'after_terminal' ? [entry] : [],
  )

type Invoke = Parameters<AgentRuntime<unknown>['invoke']>[0]
type Answer = Awaited<ReturnType<AgentRuntime<unknown>['invoke']>>
const pointOf = (entry: LoopRecordEntry): unknown => ('point' in entry ? entry.point : null)
type Slot = Readonly<{
  principal: string
  tenant: TenantId
  scope: DurableEvidence
  definition: Adoption
}>
type OriginalInvoke = Readonly<{ slot: Slot; invoke: Invoke }>

/** What Session handed the Agent when it opened the execution, kept as the first process saw it. */
function keepOriginalInvoke(w: W2World): { slots: unknown[]; invokes: unknown[] } {
  const kept = { slots: [] as unknown[], invokes: [] as unknown[] }
  const provision = w.ctx.get(agentInstanceProvisionKey) as { acquire: (input: unknown) => unknown }
  const acquire = provision.acquire.bind(provision)
  provision.acquire = input => {
    kept.slots.push(input)
    return acquire(input)
  }
  const directory = w.ctx.get(agentInstancesKey) as {
    resolve: (input: unknown) => Promise<{ ok?: AgentRuntime<unknown> }>
  }
  const resolve = directory.resolve.bind(directory)
  directory.resolve = async input => {
    const answer = await resolve(input)
    const runtime = answer.ok
    if (runtime === undefined) return answer
    const invoke: AgentRuntime<unknown>['invoke'] = request => {
      kept.invokes.push(request)
      return runtime.invoke(request)
    }
    return {
      ok: new Proxy(runtime, {
        get: (target, key, receiver) =>
          key === 'invoke' ? invoke : Reflect.get(target, key, receiver),
      }),
    }
  }
  return kept
}

type RunStarted = Readonly<{ execution: string; initial: InitialBatch; predecessor: RunId | null }>
type AttemptStarted = Readonly<{ instance: AgentInstanceRef }>

/**
 * The original invoke read back in the new process from the session log: the Run's start and first attempt, the
 * start's receipt found by its operation, the inputs as Session keeps them, and the operations derived as Session
 * derives them (`session/src/advance.ts`, the Session agent drive).
 */
async function originalInvokeOf(w: W2World): Promise<OriginalInvoke> {
  const [started] = (await w.logOf(['run.started'])).map(entry => entry.payload as RunStarted)
  const [attempt] = (await w.logOf(['run.attempt-started'])).map(
    entry => entry.payload as AttemptStarted,
  )
  if (started === undefined || attempt === undefined)
    throw new Error('the session log holds no Run')
  const { session } = intakeAccess
  const principal = ok(
    await w.workPrincipals.forSession({ actor: 'coordinator', tenant: TENANT, session }),
  )
  const access = { principal, tenant: TENANT, session }
  const start = deriveSessionOperation({
    kind: 'startRun',
    session,
    first: started.initial[0],
    predecessor: started.predecessor,
  })
  const startedBy = ok(await w.transactions.queryOperation({ ...access, operation: start }))
  if (startedBy.kind !== 'committed') throw new Error(`the Run start is ${startedBy.kind}`)
  const source = startedBy.receipt.source
  const read = async (id: InputId) => ({
    id: ok(decodeInputId(id)),
    content: ok(await w.transactions.readInput({ ...access, input: id })).message,
    source,
    priority: 'ordinary' as const,
  })
  const [first, ...rest] = started.initial
  const initial = [await read(first), ...(await Promise.all(rest.map(read)))] as const
  const operation = deriveDriveOperation({
    kind: 'invoke',
    execution: started.execution,
    initial: started.initial,
    started: source,
  })
  const slot = ok(decodeSessionSlotRef(attempt.instance))
  return {
    slot: {
      principal,
      tenant: TENANT,
      scope: sessionScopeEvidence(textOf(TENANT), session),
      definition: slot.adoption,
    },
    invoke: {
      principal,
      tenant: TENANT,
      execution: ok(decodeAgentExecutionId(started.execution)),
      operation: ok(decodeAgentOperationId(operation)),
      initial,
      grant: source,
      attendance: 'attended',
      closing: 'custody',
    },
  }
}

type Handshake = Readonly<{ request: unknown; outcome: HandoffOutcome }>

/** The message handshakes Session's handoff gave the inputs the execution was invoked with, in the first process. */
function keepHandshakes(w: W2World): Handshake[] {
  const kept: Handshake[] = []
  const handoff = hostService(w, 'handoff')
  const prepare = handoff.prepare.bind(handoff)
  handoff.prepare = async input => {
    const answer = await prepare(input)
    if (input.kind === 'invoke' && 'ok' in answer)
      kept.push({ request: input.request, outcome: answer.ok })
    return answer
  }
  return kept
}

/**
 * The scripted message handoff of the new process, in place of Session's: it recognises a handshake it gave by its
 * execution, operation and input (Agent SPEC 165) and answers the recorded outcome, with the origin of this request,
 * as Session's handoff builds it from the runtime that asks. Anything else it answers as the scripted handoff does.
 */
function recognisingHandoff(w: W2World, kept: readonly Handshake[]): void {
  const fallback = createScriptedMessageHandoff<unknown>().port.prepare
  w.handoff.prepare.always(async input => {
    const same = kept.find(one => JSON.stringify(one.request) === JSON.stringify(input.request))
    if (input.kind !== 'invoke' || same === undefined) return fallback(input)
    return succeed({ ...same.outcome, origin: { kind: 'invoke' as const, ...input.runtime } })
  })
}

/** The Agent runtime of an instance the new process's host gives for the original slot. */
async function runtimeFor(w: W2World, slot: Slot): Promise<AgentRuntime<unknown>> {
  const provision = w.ctx.get(agentInstanceProvisionKey)
  const directory = w.ctx.get(agentInstancesKey)
  if (provision === undefined || directory === undefined) throw new Error('no instances are hosted')
  const { instance } = ok(await provision.acquire(slot))
  return ok(await directory.resolve({ principal: slot.principal, tenant: slot.tenant, instance }))
}

async function statusOf(w: W2World, execution: AgentExecutionId) {
  const recovery = w.ctx.get(agentExecutionRecoveryKey)
  if (recovery === undefined) throw new Error('no execution recovery is assembled')
  return recovery.status({ ...w.agentAccess, execution })
}

async function attachmentOf(w: W2World, execution: AgentExecutionId) {
  return ok(await statusOf(w, execution)).executionAttachment
}

type TakeUp = Readonly<{
  by: string
  /** Whose message admission the new process asks; Session and Run integration is outside stage 1. */
  handoff: NonNullable<W2Options['handoff']>
  ask: (runtime: AgentRuntime<unknown>, original: OriginalInvoke) => Promise<Answer>
  /**
   * `recognised`: Agent SPEC 109, the original acceptance is answered, and the new instance does not go on under the
   * original attachment, which is another instance's. `terminal`: Agent SPEC 179, a new request after the end.
   */
  answers: 'recognised' | 'terminal'
}>

const TAKE_UPS: readonly TakeUp[] = [
  {
    by: 'the original operation (the invoke that opened the execution, sent again)',
    handoff: 'scripted',
    ask: (runtime, original) => runtime.invoke(original.invoke),
    answers: 'recognised',
  },
  {
    by: 'the original record (a resume of the execution)',
    handoff: 'external',
    ask: (runtime, { invoke }) =>
      runtime.resume({
        principal: invoke.principal,
        tenant: invoke.tenant,
        execution: invoke.execution,
        operation: ok(decodeAgentOperationId('acceptance-resume')),
        recovery: evidenceOf('acceptance/process-exited'),
        grant: invoke.grant,
      }),
    answers: 'terminal',
  },
]

describe('PD-agent-progression S2: the executor exits after the terminal, one observation registered and one owed', () => {
  it.each(TAKE_UPS)(
    'taken up by $by: keeps the registered observation and the owed one, advances no business, ends nothing again',
    async takeUp => {
      const root = await newRoot()
      const model = newModel()
      const observed: Observed[] = []
      try {
        const first = await openProcess(root, model, { enabledExtensions: observersAtEnd })
        seatObservers(first, 1, observed, never)
        const kept = keepOriginalInvoke(first)
        const handshakes = keepHandshakes(first)
        await first.createSession('pd-agent-progression-s2')
        await first.accept('in-1', INPUT)
        await first.until(
          () =>
            first.endedRuns().length === 1 &&
            observed.some(call => call.process === 1 && call.name === OWED),
          30_000,
        )
        const execution = await first.execution()
        const atExit = await entriesOf(first, execution)
        // The precondition: one terminal, the first observation registered on the record, the second owed.
        expect(atExit.filter(entry => entry.kind === 'finished')).toHaveLength(1)
        expect(membersOfEnd(atExit).map(entry => entry.index)).toEqual([0])
        const registered = membersOfEnd(atExit)[0]
        const attachedAtExit = await attachmentOf(first, execution)
        const gone = await instanceOf(first, execution)
        await first.close()

        const next = await openProcess(root, model, {
          gone,
          enabledExtensions: observersAtEnd,
          handoff: takeUp.handoff,
        })
        // The record is there to recognise the operation from until the owed observation settles it.
        const answered = Promise.withResolvers<void>()
        if (takeUp.answers === 'terminal') answered.resolve()
        seatObservers(next, 2, observed, () => answered.promise)
        if (takeUp.handoff === 'scripted') recognisingHandoff(next, handshakes)
        const resumed = appendedTo(next)
        await holdSessionScopes(next)
        const original = await originalInvokeOf(next)
        // The reading is the invoke Session made: the same slot, operation, inputs and grant.
        expect({ slots: [original.slot], invokes: [original.invoke] }).toEqual(kept)
        const runtime = await runtimeFor(next, original.slot)
        expect(runtime.instance).not.toBe(gone)
        const answer = await takeUp.ask(runtime, original)
        answered.resolve()
        console.info(`S2 taken up by ${takeUp.by}: ${JSON.stringify(answer)}`)
        // The new process runs its own checks for a while after the take-up is answered.
        await new Promise(resolve => setTimeout(resolve, 5_000))
        const record = await loopJournal(next).loadLoop({ ...next.agentAccess, execution })
        const now = 'ok' in record ? record.ok.entries : [...atExit, ...resumed]
        const observedOf = (name: string) =>
          observed.flatMap(call =>
            call.execution === String(execution) && call.name === name ? [call.process] : [],
          )

        if (takeUp.answers === 'recognised') {
          // Agent SPEC, the handover and「提交、认回与未知」: the original operation is judged before the end is, so
          // it is answered with the original execution, not opened again and with no new attachment.
          expect.soft(answer, 'the original operation is recognised').toMatchObject({
            ok: { execution },
          })
          expect(now.filter(entry => entry.kind === 'adopted')).toHaveLength(1)
        } else {
          // The resume of an execution that ended is answered with its end.
          expect.soft(answer, 'the resume is answered with the end').toEqual({
            failure: { kind: 'terminal' },
          })
        }
        // Agent SPEC「终态之后的接手」: the new process takes the open record up and observes. The record keeps what
        // it had, and gains only the end of the passage after the terminal: the owed observation and the passing
        // of the point. No attachment is made for it; with nothing left open, the read of the execution says ended.
        expect(now.slice(0, atExit.length)).toEqual(atExit)
        expect(now.slice(atExit.length).map(entry => [entry.kind, pointOf(entry)])).toEqual([
          ['agent-member', 'after_terminal'],
          ['agent-passed', 'after_terminal'],
        ])
        expect(attachedAtExit).not.toBeNull()
        expect(await statusOf(next, execution)).toEqual({ failure: { kind: 'terminal' } })
        // The registered observation is taken back as it was: not observed again, its conclusion unchanged.
        expect(observedOf(REGISTERED)).toEqual([1])
        expect(membersOfEnd(now)[0]).toEqual(registered)
        // The owed observation is concluded once, by its observer in the new process: it is never dropped and
        // never given a conclusion its observer did not give.
        expect(observedOf(OWED)).toEqual([1, 2])
        expect(membersOfEnd(now).filter(entry => entry.index === 1)).toHaveLength(1)
        // No business goes on: the record takes no input and asks, issues or feeds no call after the exit, and the
        // new process calls neither the Model nor a Tool.
        const business = (entries: readonly LoopRecordEntry[]) =>
          entries.filter(entry => ['taken', 'asked', 'issued', 'fed'].includes(entry.kind))
        expect(business(now)).toEqual(business(atExit))
        expect(model.taken).toBe(1)
        expect(next.tools.invoke.calls).toHaveLength(0)
        // Nothing ends again: one terminal on the record and in the session log, the Run still completed.
        expect(now.filter(entry => entry.kind === 'finished')).toHaveLength(1)
        expect(next.endedRuns()).toEqual([])
        expect(await next.logOf(['run.terminal'])).toHaveLength(1)
        expect(await next.lastOutcome()).toBe('completed')
        expect(await textsOf(next, 'assistant')).toEqual([REPLY])
      } finally {
        for (const w of model.worlds.splice(0)) await w.close()
        await rm(root, { recursive: true, force: true })
      }
    },
    150_000,
  )
})
