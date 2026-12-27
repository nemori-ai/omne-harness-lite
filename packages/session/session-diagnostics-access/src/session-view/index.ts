import type { Access } from '@omne-harness/legal-identity'
import type { SessionDiagnosticGap, SessionRunDiagnostic } from '../view-types.ts'
import type {
  EntryId,
  HistoryEntry,
  HistoryPage,
  SessionAccess,
  SessionFailure,
  SessionHistory,
} from '@omne-harness/session-contract'
import type { Outcome } from '@omne-harness/operation-result'
import {
  collectRuns,
  projectRun,
  undisclosedGaps,
  type ModelAnswers,
  type RunAnswers,
  type RunCollector,
  type RunSkeleton,
  type ToolAnswers,
} from './project.ts'
import { blockKey, blockReferencesOf, type BlockAnswer } from './blocks.ts'
import { originalMedia } from './reads.ts'
import { sourcesOf, type DiagnosticPorts, type DiagnosticSources } from './sources.ts'

export { createDiagnosticsCursors } from './cursor.ts'
export type { DiagnosticsCursors, DiagnosticsCursorState } from './cursor.ts'
export { PROJECTED_KINDS } from './project.ts'
export type {
  DiagnosticPorts,
  ModelAttemptReader,
  ModelFactReader,
  ModelCallInspector,
  ModelRequestReader,
  RequestBlockChoice,
  ToolCallReader,
} from './sources.ts'

export type DiagnosticsLimits = Readonly<{ maxRuns: number; maxCallsPerRun: number }>

export type ProjectionInput<P> = Readonly<{
  access: SessionAccess<P>
  history: Pick<SessionHistory<P>, 'begin' | 'next'>
  ports: DiagnosticPorts<P>
  kinds: readonly string[]
  limits: DiagnosticsLimits
  run: string | null
  pageBytes: number
  from: EntryId | null
}>

export type ProjectedPage = Readonly<{
  runs: readonly SessionRunDiagnostic[]
  gaps: readonly SessionDiagnosticGap[]
  exhausted: boolean
  scannedThrough: string
  upper: string
  continueFrom: EntryId | null
}>

export type ProjectionResult =
  | Readonly<{ kind: 'page'; page: ProjectedPage }>
  | Readonly<{ kind: 'failure'; failure: SessionFailure }>

type Scan = Readonly<{
  runs: readonly RunSkeleton[]
  exhausted: boolean
  scannedThrough: string
  upper: string
  continueFrom: EntryId | null
}>

function readPage<P>(
  input: ProjectionInput<P>,
  previous: HistoryPage | undefined,
): Promise<Outcome<HistoryPage, SessionFailure>> {
  const { access, history } = input
  if (previous === undefined)
    return history.begin({
      ...access,
      kinds: input.kinds,
      from: input.from,
      direction: 'backward',
      pageBytes: input.pageBytes,
    })
  return history.next({ ...access, cursor: previous.next as string })
}

const isOpening = (entry: HistoryEntry): boolean => entry.kind === 'session.opened'

function feedPage(collector: RunCollector, page: HistoryPage): number {
  // The page goes back: its segment is that of its last entry, and each line crossed on the way there is one session less.
  const crossed = page.entries.slice(0, -1).filter(isOpening).length
  let segment = (page.segment ?? 1) + crossed
  for (const [index, entry] of page.entries.entries()) {
    if (collector.feed(entry, segment)) return index
    if (isOpening(entry)) segment -= 1
  }
  return -1
}

function scanOf(
  filter: string | null,
  collector: RunCollector,
  page: HistoryPage,
  stoppedIn: number,
): Scan {
  const stoppedAt = collector.stoppedAt()
  const leftover = stoppedIn !== -1 && stoppedIn < page.entries.length - 1
  const continues =
    filter === null && stoppedAt !== null && (leftover || !page.exhausted || page.next !== null)
  return {
    runs: collector.runs(),
    exhausted: !continues,
    scannedThrough: stoppedAt ?? page.scannedThrough,
    upper: page.upper,
    continueFrom: continues ? (stoppedAt as EntryId) : null,
  }
}

async function scan<P>(input: ProjectionInput<P>): Promise<Scan | SessionFailure> {
  const collector = collectRuns({ run: input.run, maxRuns: input.limits.maxRuns })
  let page: HistoryPage | undefined
  let stoppedIn = -1
  do {
    const read = await readPage(input, page)
    if ('failure' in read) return read.failure
    page = read.ok
    stoppedIn = feedPage(collector, page)
  } while (stoppedIn === -1 && !page.exhausted && page.next !== null)
  return scanOf(input.run, collector, page, stoppedIn)
}

async function modelAnswersOf(
  sources: DiagnosticSources,
  reference: string,
): Promise<ModelAnswers> {
  const lookup = await sources.inspectModelCall(reference)
  const call =
    lookup.kind === 'value' && lookup.value.kind === 'found' ? lookup.value.state.call : null
  if (call === null) return { lookup, attempts: null, dispatches: null, facts: null, choices: null }
  const attempts = await sources.listModelAttempts(call)
  const listed = attempts.kind === 'value' && attempts.value.entries.length > 0
  const [dispatches, facts] = listed
    ? await Promise.all([sources.listModelDispatches(call), sources.listModelFacts(call)])
    : [null, null]
  const choices = await sources.readRequestChoices(reference)
  return { lookup, attempts, dispatches, facts, choices }
}

async function toolAnswersOf(sources: DiagnosticSources, reference: string): Promise<ToolAnswers> {
  const [current, account, diagnostics] = await Promise.all([
    sources.readToolState(reference),
    sources.readToolAccount(reference),
    sources.readToolDiagnostics(reference),
  ])
  return { current, account, diagnostics }
}

const projectedOf = (skeleton: RunSkeleton, limits: DiagnosticsLimits): number =>
  Math.min(skeleton.calls.length, limits.maxCallsPerRun)

async function answersOf(
  sources: DiagnosticSources,
  skeleton: RunSkeleton,
  projected: number,
): Promise<RunAnswers> {
  const models = new Map<string, ModelAnswers>()
  const tools = new Map<string, ToolAnswers>()
  for (const call of skeleton.calls.slice(0, projected)) {
    if (call.reference === null) continue
    if (call.kind === 'model')
      models.set(call.position, await modelAnswersOf(sources, call.reference))
    else tools.set(call.position, await toolAnswersOf(sources, call.reference))
  }
  return { models, tools, blocks: null }
}

function wantedBlocks(runs: readonly RunAnswers[]): Set<string> {
  const wanted = new Set<string>()
  for (const { models } of runs)
    for (const { choices } of models.values())
      if (choices?.kind === 'value')
        for (const choice of originalMedia(choices.value))
          wanted.add(blockKey(choice.message, choice.block))
  return wanted
}

export async function projectSessionDiagnostics<P>(
  input: ProjectionInput<P>,
): Promise<ProjectionResult> {
  const scanned = await scan(input)
  if ('kind' in scanned) return { kind: 'failure', failure: scanned }
  const access: Access<P> = { principal: input.access.principal, tenant: input.access.tenant }
  const sources = sourcesOf(access, input.ports, input.access.session)
  const runs: SessionRunDiagnostic[] = []
  const gaps: SessionDiagnosticGap[] = undisclosedGaps(input.kinds)
  const answered: RunAnswers[] = []
  for (const skeleton of scanned.runs)
    answered.push(await answersOf(sources, skeleton, projectedOf(skeleton, input.limits)))
  const wanted = wantedBlocks(answered)
  const blocks: BlockAnswer | null =
    wanted.size === 0 ? null : await blockReferencesOf(input, wanted)
  for (const [index, skeleton] of scanned.runs.entries()) {
    const answers = { ...answered[index]!, blocks }
    const one = projectRun(skeleton, projectedOf(skeleton, input.limits), answers)
    runs.push(one.value)
    gaps.push(...one.gaps)
  }
  return {
    kind: 'page',
    page: {
      runs,
      gaps: distinct(gaps),
      exhausted: scanned.exhausted,
      scannedThrough: scanned.scannedThrough,
      upper: scanned.upper,
      continueFrom: scanned.continueFrom,
    },
  }
}

function distinct(gaps: readonly SessionDiagnosticGap[]): SessionDiagnosticGap[] {
  const seen = new Set<string>()
  return gaps.filter(gap => {
    const key = `${gap.source}\u0000${gap.subject}\u0000${gap.reason}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
