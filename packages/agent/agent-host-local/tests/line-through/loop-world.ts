import { OFFICIAL_LOOP } from '@omne-harness/agent'
import { officialScript } from './official-script.ts'
import type {
  AgentExecutionId,
  AgentLoopJournal,
  CardAnswer,
  CardReply,
  DecisionCardDraft,
  DurableEvidence,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { scriptedLoops, type LoopScript } from '@omne-harness/agent-contract/testing'
import { testEvidence } from '@omne-harness/agent/testing'
import { succeed } from '@omne-harness/operation-result'
import { waitingCalls } from '@omne-harness/session-contract'
import { agentLoopJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import { operationId } from '@omne-harness/session-contract/testing'
import {
  decodeToolCallId,
  decodeToolOperationId,
  encodeToolInvocationRef,
  encodeToolOperationRef,
  resolveToolInvocationRef,
  type ToolInvocationRef,
  type ToolState,
} from '@omne-harness/tool-contract'
import { intakeAccess, ok, TENANT } from './world.ts'
import {
  evidenceOf,
  openW2World,
  replyText,
  type ModelScript,
  type W2Options,
  type W2World,
} from './w2-world.ts'

export const silent: ModelScript = () => {
  throw new Error('this loop asks the Model nothing')
}

/** A world whose session runs the one loop given, already chosen. */
export async function openLoop(
  worlds: W2World[],
  script: LoopScript,
  options: Pick<
    W2Options,
    | 'model'
    | 'tool'
    | 'wrapModels'
    | 'movableTools'
    | 'lostContact'
    | 'root'
    | 'deployedTenants'
    | 'enabledExtensions'
    | 'toolRequests'
    | 'denialBackoffMs'
    | 'handoff'
    | 'compaction'
    | 'earlier'
    | 'measure'
    | 'progression'
    | 'reconciliationDelaysMs'
    | 'maxLoopCalls'
    | 'instanceIdleMs'
  >,
): Promise<W2World> {
  const loops = scriptedLoops<unknown>({ script })
  const w = await openW2World({ ...options, loops })
  worlds.push(w)
  loops.choose('script')
  return w
}

/** A world whose session chose `default`: the engine answers that name itself, the port knows no loop by it. */
export async function openOfficial(
  worlds: W2World[],
  options: Omit<W2Options, 'loops' | 'reception'>,
): Promise<W2World> {
  const loops = scriptedLoops<unknown>({ [OFFICIAL_LOOP.definition.source]: officialScript() })
  const w = await openW2World({ ...options, loops })
  worlds.push(w)
  loops.choose('default')
  return w
}

export async function cancelRun(w: W2World, name: string) {
  const { run } = ok(await w.transactions.readWork(intakeAccess))
  if (run.kind !== 'active') throw new Error(`the Run is ${run.kind}`)
  ok(
    await w.intake.work.cancelRun({
      ...intakeAccess,
      operation: operationId(name),
      run: run.run,
      urgency: 'graceful',
    }),
  )
}

export function loopJournal(w: W2World) {
  const journal = w.ctx.get(agentLoopJournalKey)
  if (journal === undefined) throw new Error('no loop journal is assembled')
  return journal
}

/** The record as last read before it was settled, and whether it was settled. */
export async function recordUntilSettled(w: W2World, execution: AgentExecutionId, until: number) {
  const journal = loopJournal(w)
  let last: readonly LoopRecordEntry[] = []
  const deadline = Date.now() + until
  while (Date.now() < deadline) {
    const read = await journal.loadLoop({ ...w.agentAccess, execution })
    if ('failure' in read) return { entries: last, settled: read.failure.kind === 'terminal' }
    last = read.ok.entries
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  return { entries: last, settled: false }
}

/** Every entry that lands on a loop record from now on, in order: it is kept after the record is released. */
export function appendedTo(w: W2World): LoopRecordEntry[] {
  const landed: LoopRecordEntry[] = []
  const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = journal.appendLoop.bind(journal)
  journal.appendLoop = async input => {
    const answer = await append(input)
    if ('ok' in answer) landed.push(...input.append)
    return answer
  }
  return landed
}

/** Each message handoff the engine resolves from now on: the source it named and what message admission decided. */
export function resolvedBy(w: W2World): Readonly<{ source: string; decision: string }>[] {
  const resolved: Readonly<{ source: string; decision: string }>[] = []
  const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = journal.appendLoop.bind(journal)
  journal.appendLoop = async input => {
    const answer = await append(input)
    const { handoff } = input
    if (
      'ok' in answer &&
      handoff?.kind === 'resolve' &&
      handoff.outcome.request.kind === 'execution'
    )
      resolved.push({
        source: handoff.outcome.request.source.kind,
        decision: handoff.outcome.decision.kind,
      })
    return answer
  }
  return resolved
}

/** The entries of the execution's record as it is now. */
export async function entriesOf(w: W2World, execution: AgentExecutionId) {
  const read = await loopJournal(w).loadLoop({ ...w.agentAccess, execution })
  if ('failure' in read) throw new Error(`the record is not readable: ${read.failure.kind}`)
  return read.ok.entries
}

/** The call Tool runs for the one tool call this execution waits for. */
export async function waitedToolCall(w: W2World, execution: AgentExecutionId) {
  const read = await loopJournal(w).loadLoop({ ...w.agentAccess, execution })
  if ('failure' in read) throw new Error(`the record is not readable: ${read.failure.kind}`)
  const pending = read.ok.effects.find(effect => effect.pending?.kind === 'tool')?.pending
  if (pending?.kind !== 'tool' || pending.association !== 'associated')
    throw new Error('the execution waits for no tool call Tool took')
  return pending.reference
}

/** Where the result of the one call the session lists in the background is consumed, once it lists one. */
export async function backgroundConsumption(w: W2World): Promise<string> {
  let found: string | undefined
  await w.until(async () => {
    const { backgroundCalls } = ok(await w.probe.readWork(intakeAccess))
    found = backgroundCalls?.length === 1 ? backgroundCalls[0]?.consumption : undefined
    return found !== undefined
  }, 15_000)
  return String(found)
}

/** Whether the custodian took the result consumed there: the session keeps it as an input. */
export async function takenAsInput(w: W2World, consumption: string): Promise<boolean> {
  const { backgroundCalls } = ok(await w.probe.readWork(intakeAccess))
  return (backgroundCalls ?? []).some(
    call => call.consumption === consumption && call.settled === 'input',
  )
}

/** A person behind a card port the processes share: a round is presented once, and read as `reply` says now. */
export type Person = { presented: Map<string, readonly DurableEvidence[]>; reply: CardReply }

export const PENDING: CardReply = { kind: 'pending' }
export const answered = (option: string): CardAnswer => ({
  kind: 'chosen',
  option,
  value: null,
  evidence: testEvidence(`answer/${option}`),
})

export function seatPerson(w: W2World, person: Person): void {
  w.cards.present.always(async input => {
    const cards = input.requests.map(request => testEvidence(`card/${request.identity}`))
    person.presented.set(input.round, cards)
    return succeed(cards)
  })
  w.cards.lookup.always(async input => {
    const cards = person.presented.get(input.round)
    return succeed(
      cards === undefined
        ? { kind: 'not-presented', exclusion: testEvidence(`absent/${input.round}`) }
        : { kind: 'presented', cards },
    )
  })
  w.cards.read.always(async () => succeed(person.reply))
}

/** Admission asks a person with this card until it is handed an answer, then lets the action out. */
export function askingAdmission(w: W2World, card: DecisionCardDraft): void {
  w.admission.always(async input =>
    succeed(
      input.decision === null
        ? { kind: 'need-decision', card, evidence: testEvidence('admission/asks') }
        : { kind: 'allow', evidence: testEvidence('admission/answered') },
    ),
  )
}

/** The calls the session lists as waiting on a person. */
export async function waitingOn(w: W2World) {
  return waitingCalls(ok(await w.probe.readWork(intakeAccess)))
}

/** The reference the world's Tool gives the call it took `index`-th. */
export function toolReferenceAt(index: number): ToolInvocationRef {
  return ok(
    encodeToolInvocationRef({
      tenant: TENANT,
      call: ok(decodeToolCallId(`tcall_w2_${index}`)),
      admission: ok(decodeToolOperationId(`top_w2_${index}`)),
    }),
  )
}

/** Tool takes every control it is told and confirms it; `told` keeps the call and the intent of each. */
export function toolTakesControls(w: W2World, told: { reference: string; intent: string }[]): void {
  w.tools.commands.control.always(async input => {
    told.push({ reference: input.reference, intent: input.intent.kind })
    const parts = ok(resolveToolInvocationRef(input.reference, TENANT))
    const operation = ok(decodeToolOperationId(`top_w2_control_${told.length}`))
    return {
      kind: 'committed',
      operation: ok(encodeToolOperationRef({ ...parts, operation })),
      receipt: {
        operation,
        state: {} as ToolState,
        progress: { kind: 'accepted', evidence: evidenceOf(`w2/tool/control/${told.length}`) },
      },
    }
  })
}

/** Session asks to stop the one Tool call `reference` names, again until it holds the call. */
export async function stopToolCall(w: W2World, reference: ToolInvocationRef, name: string) {
  let attempt = 0
  await w.until(async () => {
    attempt += 1
    const stop = await w.intake.work.stopCall({
      ...intakeAccess,
      operation: operationId(`${name}-${attempt}`),
      producer: { kind: 'tool', call: reference },
    })
    return 'ok' in stop && stop.ok.answer.kind !== 'not-found'
  }, 15_000)
}

/** Two calls a loop makes at once, each held by Tool until its gate opens; `heard` keeps what each was answered. */
export function twoCallsOut() {
  const heard: unknown[] = []
  const gates = [Promise.withResolvers<void>(), Promise.withResolvers<void>()] as const
  const script: LoopScript = async call => {
    heard.splice(0)
    await call('take')
    const answers = await Promise.all([
      call('tool', { name: 'read_file', arguments: { path: 'A.md' } }),
      call('tool', { name: 'read_file', arguments: { path: 'B.md' } }),
    ])
    heard.push(...answers)
    return call('finish', 'both answered')
  }
  const tool = (index: number) => ({
    content: [replyText(`read-${index}`, `read ${index}`)],
    ...(index < 2 ? { hold: gates[index]!.promise } : {}),
  })
  return { heard, script, tool, open: () => gates.forEach(gate => gate.resolve()) }
}
