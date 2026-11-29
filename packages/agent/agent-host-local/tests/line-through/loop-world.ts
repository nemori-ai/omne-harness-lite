import { OFFICIAL_LOOP } from '@omne-harness/agent'
import type {
  AgentExecutionId,
  AgentLoopJournal,
  CardAnswer,
  CardReply,
  DecisionCardDraft,
  DurableEvidence,
  LoopData,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { scriptedLoops, type LoopScript } from '@omne-harness/agent-contract/testing'
import { testEvidence } from '@omne-harness/agent/testing'
import { succeed } from '@omne-harness/operation-result'
import { waitingCalls } from '@omne-harness/session-contract'
import { agentLoopJournalKey } from '@omne-harness/agent-cordis-contract/cordis'
import { operationId } from '@omne-harness/session-contract/testing'
import { intakeAccess, ok } from './world.ts'
import { openW2World, type ModelScript, type W2Options, type W2World } from './w2-world.ts'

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
    | 'denialBackoffMs'
    | 'handoff'
    | 'compaction'
    | 'earlier'
    | 'measure'
    | 'wrapAgentDependencies'
    | 'progression'
  >,
): Promise<W2World> {
  const loops = scriptedLoops<unknown>({ script })
  const w = await openW2World({ reception: 'routed', ...options, loops })
  worlds.push(w)
  loops.choose('script')
  return w
}

const ENTRIES = ['take', 'model', 'act', 'tool', 'compact', 'extend', 'finish', 'fail'] as const
type Call = (argument?: LoopData) => Promise<LoopData>
type Body = (...calls: Call[]) => Promise<LoopData | null>
const AsyncFunction = Object.getPrototypeOf(async () => undefined).constructor as new (
  ...parameters: string[]
) => Body

/** The official loop's own source, each call a global of the script as the program facility gives it. */
export function officialScript(): LoopScript {
  const body = new AsyncFunction(...ENTRIES, OFFICIAL_LOOP.definition.source)
  return call =>
    body(
      ...ENTRIES.map(
        entry => (argument?: LoopData) =>
          argument === undefined ? call(entry) : call(entry, argument),
      ),
    )
}

/** A world whose session chose `default`: the engine answers that name itself, the port knows no loop by it. */
export async function openOfficial(
  worlds: W2World[],
  options: Omit<W2Options, 'loops' | 'reception'>,
): Promise<W2World> {
  const loops = scriptedLoops<unknown>({ [OFFICIAL_LOOP.definition.source]: officialScript() })
  const w = await openW2World({ reception: 'routed', ...options, loops })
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
