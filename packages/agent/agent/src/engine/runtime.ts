import type { ContentBlock } from '@omne-harness/content-block'
import {
  LOOP_DEFINITION_CATALOG,
  checkLoopGraph,
  definitionLoopStanding,
  foldLoopRecord,
  loopFit,
  loopGraphNeeds,
  loopLackMayPass,
  loopLackText,
  withLoopFacts,
  type Access,
  type Adoption,
  type AgentAdoptions,
  type AgentExecutionHandle,
  type AgentExecutionId,
  type AgentHandle,
  type AgentInstanceId,
  type DurableEvidence,
  type AgentRuntime,
  type AgentRuntimeControl,
  type AgentState,
  type Authority,
  type LoopAttendance,
  type LoopLack,
  type LoopNeeds,
  type LoopStanding,
  type NestedActionAdmission,
  type Failure,
  type LoopFailure,
  type LoopJournalOpen,
  type LoopRecordRead,
  type LoopRecordView,
  type OriginalInputAcceptance,
  type Reply,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { accessGuard, type AccessGuard } from '../access.ts'
import { brokenReplyDelaysOf, maxLoopCallsOf, maxWakeTransitionsOf } from '../configuration.ts'
import { controlOperation } from '../control.ts'
import { agentEvidence } from '../identities.ts'
import { canonical } from '../canonical.ts'
import type { AgentDependencies, AgentRuntimeOptions } from '../construction.ts'
import { acceptanceOf, initialHandoffs, nonEmpty, rejectedInput } from '../initial-admission.ts'
import { createAgentMeasurer, type AgentMeasure, type AgentMeasurer } from '../measure.ts'
import { nestedInbox } from '../nested-inbox.ts'
import { withdrawRegistration } from '../registration.ts'
import { creationRefusal } from '../creation.ts'
import { submitAccepting, type Ended } from '../submit.ts'
import { OFFICIAL_LOOP, resolveLoop } from '../official-loop/index.ts'
import { releaseWaits } from './control-steps.ts'
import { liveLoopLacks } from './live-loops.ts'
import {
  LoopDrive,
  drivenLoop,
  type DrivenLoop,
  type LoopEngineDependencies,
  type LoopEnginePorts,
} from './drive.ts'
import { RuntimeSlot, type Attempt } from './slot.ts'

export type LoopInvoke<P> = Parameters<AgentRuntime<P>['invoke']>[0] &
  Readonly<{ loop: string | Readonly<{ digest: string }> | null }>

/** The runtime of the loop engine: an execution it opens is driven by the loop the session chose. */
export type LoopRuntime<P> = AgentRuntimeControl<P> &
  Readonly<{
    nested: NestedActionAdmission<P>
    observation: Required<AgentHandle<P>>
    invoke(input: LoopInvoke<P>): Reply<AgentExecutionHandle<P>>
    resume(input: Parameters<AgentRuntime<P>['resume']>[0]): Reply<AgentExecutionHandle<P>>
    close(
      input: Parameters<AgentRuntime<P>['close']>[0] & Readonly<{ stuck: string | null }>,
    ): ReturnType<AgentRuntime<P>['close']>
    /** Idle; reserved while an opening it submitted has an unknown commit; occupied by the execution it drives. */
    state(): AgentState
  }>

export type LoopRuntimeDependencies<P, B extends ContentBlock> = LoopEngineDependencies<P, B> &
  Pick<AgentDependencies<P, B>, 'access' | 'registration'>

export type LoopRuntimeReports = Readonly<{
  stopped(
    execution: AgentExecutionId,
    failure: Failure | null,
    calls: number,
    closing: boolean,
  ): void
  endedFailed(execution: AgentExecutionId, failure: LoopFailure): void
  waiting(execution: AgentExecutionId, failure: Unavailable, calls: number): void
  measure?: AgentMeasure
}>

type Unavailable = Extract<Failure, { kind: 'unavailable' }>

const foreign: Failure = {
  kind: 'invalid',
  field: 'execution',
  reason: 'not the execution of this handle',
}

type InvocationRuntime = Readonly<{
  instance: AgentInstanceId
  scope: DurableEvidence
  definition: Adoption
  grant: DurableEvidence | null
}>

type Kept<P, B extends ContentBlock> = Readonly<{
  deps: LoopRuntimeDependencies<P, B>
  guard: AccessGuard<P>
  ended: Ended<P>
}>

function handleOf<P, B extends ContentBlock>(
  { deps, guard, ended }: Kept<P, B>,
  execution: AgentExecutionId,
  driven: () => LoopDrive<P, B> | undefined,
): AgentExecutionHandle<P> {
  const target = { kind: 'execution' as const, execution }
  return {
    execution,
    input: {
      async submit(input) {
        const passed = await guard(input, 'submit', target)
        if ('failure' in passed) return passed
        if (input.execution !== execution) return fail(foreign)
        const answer = await submitAccepting(deps, input, ended)
        if (!('ok' in answer)) return answer
        const released =
          input.value.priority === 'urgent' ? await releaseWaits(deps, input, answer.ok) : answer
        driven()?.poke()
        return released
      },
    },
    control: {
      async control(input) {
        const passed = await guard(input, 'control', target)
        if ('failure' in passed) return passed
        return fail({ kind: 'unsupported' })
      },
    },
    output: {
      async read(input) {
        const passed = await guard(input, 'read', target)
        if ('failure' in passed) return passed
        return input.execution === execution ? deps.journal.output.read(input) : fail(foreign)
      },
      async *events(input) {
        const passed = await guard(input, 'events', target)
        if ('failure' in passed) return yield passed
        if (input.execution !== execution) return yield fail(foreign)
        yield* deps.journal.output.events(input)
      },
      async acknowledge(input) {
        const passed = await guard(input, 'acknowledge', target)
        if ('failure' in passed) return passed
        return fail({ kind: 'unsupported' })
      },
    },
  }
}

const endedReason = ({ kind }: Failure) =>
  kind === 'denied' || kind === 'invalid' ? ('denied' as const) : ('unavailable' as const)

// Every initial input passes message admission before the execution opens with them.
type Opening<P> = Readonly<{ request: LoopJournalOpen<P>; loop: DrivenLoop; asked: string }>

const askedOf = <P>({ execution, initial, grant, loop }: LoopInvoke<P>): string =>
  canonical({ execution, initial, grant, loop })

export type LoopPin = Readonly<{ name: string; version: string }> | Readonly<{ digest: string }>
type Found = Readonly<{ pin: LoopPin; loop: DrivenLoop }>
type LoopSources<P> = Pick<LoopEnginePorts<P>, 'definitions' | 'graphs'>

const notTaken = (reason: string): Failure => ({ kind: 'invalid', field: 'loop', reason })

async function loopOf<P>(
  { definitions, graphs }: LoopSources<P>,
  at: Access<P>,
  asked: Readonly<{ name: string; version?: string }> | Readonly<{ digest: string }>,
  execution: AgentExecutionId | undefined,
): Reply<Found> {
  if ('digest' in asked) {
    const { digest } = asked
    const read = await graphs.read({ ...at, digest, ...(execution ? { execution } : {}) })
    if ('failure' in read) return read
    const checked = checkLoopGraph(read.ok, [])
    if ('ok' in checked)
      return succeed({ pin: { digest }, loop: { graph: checked.ok, points: [] } })
    return fail(notTaken(`the graph ${digest} does not pass its check: ${checked.failure}`))
  }
  const resolved = await resolveLoop(definitions, { ...at, ...asked })
  if ('failure' in resolved) return resolved
  const { name, version, definition } = resolved.ok
  return succeed({ pin: { name, version }, loop: drivenLoop(definition) })
}

// AG-53, AG-66: judged once, here, before the adoption is written. The scope lists names: a graph handed in is not one.
function unfitOf(
  pin: LoopPin,
  needs: LoopNeeds,
  standing: LoopStanding,
  live: readonly LoopLack[],
): Failure | null {
  const handed = 'digest' in pin
  const fit = handed
    ? loopFit(pin.digest, needs, { ...standing, scope: { kind: 'any' } })
    : loopFit(pin.name, needs, standing)
  const lacks = [...(fit.fits ? [] : fit.lacks), ...live]
  if (lacks.length === 0) return null
  const loop = handed ? `the loop graph ${pin.digest}` : `the loop ${pin.name}`
  const said = `${loop} does not fit this Agent definition: ${lacks.map(loopLackText).join('; ')}`
  return lacks.every(lack => loopLackMayPass(lack, standing))
    ? { kind: 'unavailable', owner: 'agent-definition', diagnostic: said }
    : notTaken(said)
}

const CLOSED_OPEN = 'the coordinator closed the Run of an execution with no cancel and no end'

export type LoopChoosing<P> = Readonly<{ adoptions: AgentAdoptions<P>; loops: LoopSources<P> }>

export async function chosenLoop<P>(
  { adoptions, loops }: LoopChoosing<P>,
  at: Access<P>,
  definition: Adoption,
  loop: LoopInvoke<P>['loop'],
  execution?: AgentExecutionId | undefined,
): Reply<Found & Readonly<{ standing: LoopStanding }>> {
  const adopted = await adoptions.resolve({ ...at, adoption: definition })
  if ('failure' in adopted) return adopted
  const standing = definitionLoopStanding(adopted.ok.definition)
  const chosen = loop ?? standing.default ?? OFFICIAL_LOOP.name
  const asked = typeof chosen === 'string' ? { name: chosen } : chosen
  const found = await loopOf(loops, at, asked, execution)
  return 'failure' in found ? found : succeed({ ...found.ok, standing })
}

async function openingOf<P, B extends ContentBlock>(
  deps: LoopRuntimeDependencies<P, B>,
  input: LoopInvoke<P>,
  runtime: InvocationRuntime,
): Reply<Opening<P>> {
  const { execution, operation, principal, tenant } = input
  const at = { principal, tenant }
  const found = await chosenLoop(deps, at, runtime.definition, input.loop, execution)
  if ('failure' in found) return found
  const { pin, loop, standing } = found.ok
  // A model kind that has none to choose is answered by the call that needs one, as one model turned off is.
  const needs = { ...loopGraphNeeds(loop.graph, LOOP_DEFINITION_CATALOG), modelKinds: [] }
  const given = await deps.loops.definitions.facts({ principal, tenant, asks: needs })
  if ('failure' in given) return given
  const live = await liveLoopLacks(deps.loops.definitions, { principal, tenant }, loop.graph)
  if ('failure' in live) return live
  const unfit = unfitOf(pin, needs, withLoopFacts(standing, given.ok), live.ok)
  if (unfit !== null) return fail(unfit)
  const originals = await originalsOf(deps, input, runtime)
  if ('failure' in originals) return originals
  const adoption = { ...pin, attendance: input.attendance, closing: input.closing ?? 'custody' }
  const request = {
    principal,
    tenant,
    execution,
    operation,
    originals: originals.ok,
    runtime,
    adoption,
  }
  return succeed({ request, loop, asked: askedOf(input) })
}

const HANDOFFS_AT_ONCE = 8

async function originalsOf<P, B extends ContentBlock>(
  deps: LoopRuntimeDependencies<P, B>,
  input: LoopInvoke<P>,
  runtime: InvocationRuntime,
): Promise<Outcome<readonly [OriginalInputAcceptance, ...OriginalInputAcceptance[]], Failure>> {
  const { execution, operation, initial, principal, tenant } = input
  const requests = initialHandoffs(execution, operation, initial)
  if ('failure' in requests) return requests
  const originals: OriginalInputAcceptance[] = []
  for (let at = 0; at < requests.ok.length; at += HANDOFFS_AT_ONCE) {
    const together = requests.ok.slice(at, at + HANDOFFS_AT_ONCE)
    const answers = await Promise.all(
      together.map(request =>
        deps.handoff.prepare({ principal, tenant, kind: 'invoke', request, runtime }),
      ),
    )
    for (const [index, prepared] of answers.entries()) {
      if ('failure' in prepared) return prepared
      const { decision } = prepared.ok
      if (decision.kind === 'rejected') return fail(rejectedInput(together[index]!, decision))
      originals.push(acceptanceOf(together[index]!, prepared.ok))
    }
  }
  const listed = nonEmpty(originals)
  return listed === null
    ? fail({ kind: 'invalid', field: 'initial', reason: 'no initial input' })
    : succeed(listed)
}

function drivesOf<P, B extends ContentBlock>(
  deps: LoopRuntimeDependencies<P, B>,
  { binding, configuration }: AgentRuntimeOptions,
  reports: LoopRuntimeReports,
  measurer: AgentMeasurer,
  inbox: ReturnType<typeof nestedInbox>,
  stood: () => void,
) {
  return (
    access: Access<P>,
    execution: AgentExecutionId,
    authority: Authority,
    loop: DrivenLoop,
    attendance: LoopAttendance,
    closes: boolean,
  ) =>
    new LoopDrive(deps, {
      access,
      execution,
      authority,
      scope: binding.scope,
      definition: binding.definition,
      jointCommits: configuration.jointCommits,
      loop,
      attendance,
      closes,
      backoffMs: configuration.denialBackoffMs,
      brokenReplyDelaysMs: brokenReplyDelaysOf(configuration),
      callLimit: maxLoopCallsOf(configuration),
      transitionLimit: maxWakeTransitionsOf(configuration),
      compactionProvider: configuration.compactionProvider,
      delaysMs: configuration.reconciliationDelaysMs,
      toolConcurrency: configuration.toolConcurrency,
      nested: () => inbox.pending(execution),
      endedFailed: failure => reports.endedFailed(execution, failure),
      waiting: (failure, calls) => reports.waiting(execution, failure, calls),
      stood,
      measurer,
    })
}

type DriveOf<P, B extends ContentBlock> = ReturnType<typeof drivesOf<P, B>>

// Unavailable leaves an opening already unknown still unknown; a first one it did not commit.
async function attemptOpen<P, B extends ContentBlock>(
  deps: LoopRuntimeDependencies<P, B>,
  driveOf: DriveOf<P, B>,
  input: LoopInvoke<P>,
  runtime: InvocationRuntime,
  known: Opening<P> | null,
): Promise<Attempt<LoopDrive<P, B>, Opening<P>>> {
  const pending = known === null ? await openingOf(deps, input, runtime) : succeed(known)
  if ('failure' in pending) return { kind: 'not-taken', failure: pending.failure }
  const { request, loop } = pending.ok
  const opened = await deps.loops.journal.openLoop(request)
  if ('failure' in opened) {
    const { failure } = opened
    const unknown =
      failure.kind === 'commit-unknown' || (failure.kind === 'unavailable' && known !== null)
    return unknown
      ? { kind: 'unknown', opening: pending.ok, failure }
      : { kind: 'not-taken', failure }
  }
  const { principal, tenant, execution, adoption } = request
  const at = { principal, tenant }
  const drive = driveOf(at, execution, opened.ok.authority, loop, adoption.attendance, false)
  return { kind: 'driven', drive }
}

// A receiver that throws changes no outcome and leaves no rejection behind (Agent SPEC 183, 189).
function heard(reports: LoopRuntimeReports): LoopRuntimeReports {
  const quiet =
    <A extends unknown[]>(report: (...args: A) => void) =>
    (...args: A) => {
      try {
        report(...args)
      } catch {}
    }
  return {
    ...reports,
    stopped: quiet(reports.stopped),
    endedFailed: quiet(reports.endedFailed),
    waiting: quiet(reports.waiting),
  }
}

const runtimeOf = (
  { instance, scope, definition }: AgentRuntimeOptions['binding'],
  { grant }: Pick<LoopInvoke<unknown>, 'grant'>,
): InvocationRuntime => ({ instance, scope, definition, grant })

export function createLoopRuntime<P, B extends ContentBlock>(
  deps: LoopRuntimeDependencies<P, B>,
  options: AgentRuntimeOptions,
  given: LoopRuntimeReports,
): Outcome<LoopRuntime<P>, Failure> {
  const reports = heard(given)
  const refusal = creationRefusal(deps, options)
  if (refusal !== undefined) return fail(refusal)
  const { binding } = options
  const guard = accessGuard<P>(binding.tenant, deps.access)
  const { instance } = binding
  const measurer = createAgentMeasurer(reports.measure, binding.tenant)
  const refused = (answer: Outcome<unknown, Failure>) => 'failure' in answer
  const slot = new RuntimeSlot<LoopDrive<P, B>, Opening<P>>(
    instance,
    (execution, drive, failure) => {
      inbox.stopped(execution)
      reports.stopped(execution, failure, drive.reached, drive.closingOut)
    },
  )
  const inbox = nestedInbox(
    execution => slot.driveOf(execution) !== undefined,
    execution => slot.driveOf(execution)?.poke(),
  )
  const driveOf = drivesOf(deps, options, reports, measurer, inbox, () => slot.wake())

  const ended: Ended<P> = async at => {
    const read = await deps.loops.journal.loadLoop(at)
    if ('failure' in read) return read
    const folded = foldLoopRecord(read.ok.entries)
    return succeed(!('ok' in folded) || folded.ok.state.kind !== 'open')
  }

  const handle = (execution: AgentExecutionId): AgentExecutionHandle<P> =>
    handleOf({ deps, guard, ended }, execution, () => slot.driveOf(execution))
  const answered =
    (execution: AgentExecutionId) =>
    (outcome: Outcome<null, Failure>): Outcome<AgentExecutionHandle<P>, Failure> =>
      'failure' in outcome ? outcome : succeed(handle(execution))

  return succeed({
    async invoke(input) {
      const passed = await guard(input, 'invoke', { kind: 'instance', instance })
      if ('failure' in passed) return passed
      const { execution, operation } = input
      const admitted = { execution, operation, asked: askedOf(input) }
      const row = slot.row(admitted)
      switch (row.kind) {
        case 'refused':
          return fail(row.failure)
        case 'recognised':
          return succeed(handle(execution))
        case 'join':
          return answered(execution)(await row.outcome)
        case 'recall':
        case 'retry':
        case 'admit': {
          const known = row.kind === 'retry' ? row.opening : null
          const attempt = () => attemptOpen(deps, driveOf, input, runtimeOf(binding, input), known)
          const taken = () =>
            row.kind === 'recall' ? slot.recall(admitted, attempt) : slot.admit(admitted, attempt)
          return measurer.segment(
            'accept',
            execution,
            async () => answered(execution)(await taken()),
            refused,
          )
        }
      }
    },
    async resume(input) {
      const { execution, operation } = input
      const passed = await guard(input, 'resume', { kind: 'execution', execution })
      if ('failure' in passed) return passed
      const taken = () => slot.resume(execution, operation, () => takeUp(input))
      return measurer.segment(
        'accept',
        execution,
        async () => answered(execution)(await taken()),
        refused,
      )
    },
    async close(input) {
      const target = { kind: 'execution', execution: input.execution } as const
      const passed = await guard(input, 'resume', target)
      return 'failure' in passed ? passed : closeOut(deps, driveOf, slot, input)
    },
    quiesce: input => {
      const { principal, tenant, operation, reason } = input
      return slot.quiesce(
        () => guard(input, 'quiesce', { kind: 'instance', instance }),
        operation,
        reason,
        () => withdrawRegistration(deps.registration, { principal, tenant, operation, reason }),
      )
    },
    async handOver(input) {
      const { execution, operation, reason } = input
      const passed = await guard(input, 'detach', { kind: 'execution', execution })
      if ('failure' in passed) return passed
      return slot.handOver(execution, { operation, reason })
    },
    nested: inbox.guarded(input =>
      guard(input, 'submit', { kind: 'execution', execution: input.execution }),
    ),
    observation: {
      instance,
      async *observe(input) {
        const passed = await guard(input, 'observe', { kind: 'instance', instance })
        if ('failure' in passed) return yield { kind: 'ended', reason: endedReason(passed.failure) }
        yield* slot.observe(input.signal)
      },
      async *standing(input) {
        const passed = await guard(input, 'observe', { kind: 'instance', instance })
        if ('failure' in passed) return yield { kind: 'ended', reason: endedReason(passed.failure) }
        yield* slot.standings(input.execution, input.signal)
      },
    },
    state: () => slot.state(),
  })

  async function takeUp(
    input: Parameters<LoopRuntime<P>['resume']>[0],
  ): Promise<Attempt<LoopDrive<P, B>, Opening<P>>> {
    const { execution, operation, principal, tenant, grant, recovery } = input
    const at = { principal, tenant }
    const found = await recorded(deps.loops, at, execution)
    if ('failure' in found) return { kind: 'not-taken', failure: found.failure }
    const { view, loop } = found.ok
    const attached = await deps.journal.attach({
      principal,
      tenant,
      execution,
      operation,
      instance,
      grant,
      recovery,
      takeover: null,
    })
    if ('failure' in attached) return { kind: 'not-taken', failure: attached.failure }
    const { attendance } = view.adoption
    const drive = driveOf(at, execution, attached.ok.authority, loop, attendance, false)
    return { kind: 'driven', drive }
  }
}

async function folded<P>(
  loops: Pick<LoopEnginePorts<P>, 'journal'>,
  at: Access<P>,
  execution: AgentExecutionId,
) {
  const read = await loops.journal.loadLoop({ ...at, execution })
  if ('failure' in read) return read
  const view = foldLoopRecord(read.ok.entries)
  if ('ok' in view) return succeed({ read: read.ok, view: view.ok })
  const reason = `the loop record breaks ${view.failure.rule} at ${view.failure.at}`
  return fail<Failure>({ kind: 'invalid', field: 'execution', reason })
}

export async function recorded<P>(
  loops: LoopSources<P> & Pick<LoopEnginePorts<P>, 'journal'>,
  at: Access<P>,
  execution: AgentExecutionId,
) {
  const found = await folded(loops, at, execution)
  return 'failure' in found ? found : driven(loops, at, found.ok, execution)
}

async function driven<P>(
  loops: LoopSources<P>,
  at: Access<P>,
  { read, view }: Readonly<{ read: LoopRecordRead; view: LoopRecordView }>,
  execution: AgentExecutionId,
) {
  const { attendance: _attendance, closing: _closing, ...pin } = view.adoption
  const found = await loopOf(loops, at, pin, execution)
  if ('failure' in found) return found
  return succeed({ read, view, loop: found.ok.loop })
}

async function closeOut<P, B extends ContentBlock>(
  { loops, journal }: Pick<LoopRuntimeDependencies<P, B>, 'loops' | 'journal'>,
  driveOf: ReturnType<typeof drivesOf<P, B>>,
  slot: RuntimeSlot<LoopDrive<P, B>, Opening<P>>,
  { principal, tenant, execution, stuck }: Parameters<LoopRuntime<P>['close']>[0],
): ReturnType<LoopRuntime<P>['close']> {
  const at = { principal, tenant }
  const closing = succeed({ kind: 'closing' } as const)
  const abandon = async (reason: string): ReturnType<LoopRuntime<P>['close']> => {
    const answered = await journal.abandon({
      ...at,
      execution,
      operation: controlOperation(execution, 'loop', 'abandon'),
      cause: agentEvidence(`${execution}/abandoned`, reason),
    })
    return 'ok' in answered || answered.failure.kind === 'terminal' ? closing : answered
  }
  const record = await folded(loops, at, execution)
  if ('failure' in record) {
    if (record.failure.kind === 'terminal') return succeed({ kind: 'settled' })
    return record.failure.kind === 'invalid' ? abandon(record.failure.reason) : record
  }
  const { read, view } = record.ok
  const abandoned = read.state.kind === 'ended' && view.state.kind !== 'finished'
  if (abandoned) return closing
  const cancelling = read.controls.some(control => control.command.kind === 'cancel')
  if (view.state.kind === 'open' && !cancelling) return abandon(CLOSED_OPEN)
  const unobserved = view.passes.some(
    pass => pass.point === 'after_terminal' && pass.outcome === null,
  )
  const waits = view.state.kind === 'finished' && !unobserved
  if (stuck !== null && !waits) return abandon(stuck)
  const found = await driven(loops, at, record.ok, execution)
  if ('failure' in found) return found
  if (waits) return closing
  const { attendance } = view.adoption
  const drive = driveOf(at, execution, read.lastAttachment, found.ok.loop, attendance, true)
  const taken = slot.close(execution, drive)
  return 'failure' in taken ? taken : closing
}
