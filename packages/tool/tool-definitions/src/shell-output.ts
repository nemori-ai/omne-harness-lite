import type {
  BetweenSegments,
  CommandOutcome,
  OutputChunk,
  ProcessHandle,
  ResidueReport,
} from '@omne-harness/execution-environment-contract'
import { confinementLines, neverBegan } from './confinement-lines.ts'
import type { Answer } from './program-side.ts'
import type { OutputStage } from './shell-staging.ts'
import { testsBrief, TestTotalsReader } from './test-totals.ts'
import type { TestRunner } from './tests-run.ts'
import { bounded, TextWindow, utf8Length } from './text.ts'

const PRINTED_BYTES = 16_384
type Stream = OutputChunk['stream']
type StreamState = {
  readonly text: TextWindow
  decoder: InstanceType<typeof TextDecoder>
  next: number
  gaps: TextWindow
  discarded: number
  totals: TestTotalsReader
}
function streamHeader(stream: Stream, state: StreamState, budget: number): string {
  return `${stream} facility_gaps=${state.gaps.render(Math.floor(budget / 3)) || 'none'} discarded_observed_bytes=${state.discarded}\n`
}

const SECTION = /^(?:stdout|stderr|terminal) facility_gaps=\S+ discarded_observed_bytes=\d+$/mu
const ENDING = /^completed exit=(\{[^}\n]*\})/mu

/** Of the text of a command that ended: its exit code, and what the program printed without the words around it. Null: the text does not tell. */
export function readShellText(
  text: string,
): Readonly<{ exitCode: number | null; printed: string | null }> {
  const [head = '', ...streams] = text.split(SECTION)
  const [, exit] = ENDING.exec(head) ?? []
  const { code } = (exit === undefined ? {} : JSON.parse(exit)) as Readonly<{ code?: unknown }>
  return {
    exitCode: typeof code === 'number' ? code : null,
    printed:
      streams.length === 0
        ? null
        : streams
            .map(each => each.trim())
            .filter(each => each !== '')
            .join('\n'),
  }
}

function allocateStreamBudgets(
  sections: readonly [Stream, StreamState][],
  initialBudget: number,
): Map<Stream, number> {
  const budgets = new Map<Stream, number>()
  let remainingBudget = initialBudget
  let pending = [...sections]
  while (pending.length > 0) {
    const share = Math.max(0, Math.floor(remainingBudget / pending.length))
    let lockedAny = false
    for (const [stream, state] of pending) {
      const whole = state.text.whole()
      if (whole === null) continue
      const needed = utf8Length(streamHeader(stream, state, share)) + utf8Length(whole) + 1
      if (needed <= share) {
        budgets.set(stream, needed)
        remainingBudget = Math.max(0, remainingBudget - needed)
        lockedAny = true
      }
    }
    if (!lockedAny) {
      for (const [stream] of pending) budgets.set(stream, share)
      break
    }
    pending = pending.filter(([stream]) => !budgets.has(stream))
  }
  return budgets
}

const NOT_KNOWN =
  'Shell execute: the command started, but how it ended is not known. Check what it did before you send it again. What it left:'
const NOT_BEGUN = 'Shell execute: the command did not run, and nothing was changed:'
const CUT =
  'part of the output is not shown: to read all of it, have the command write it to a file, and read that\n'

type Collected = Readonly<{
  outcome: CommandOutcome | undefined
  known: boolean
  text: string
  streams: ReadonlyMap<Stream, StreamState>
  program: boolean
}>
function processAnswer({ outcome, known, text, streams, program }: Collected): Answer {
  if (!known) return { failure: { kind: 'reported', text: `${NOT_KNOWN}\n${text}` } }
  const data = valueOf(outcome, streams)
  const brief = briefOf(outcome, streams)
  const told = brief === undefined ? { text } : { text, brief }
  if (data !== undefined) return { ...told, data }
  if (!program) return told
  const seen = [...streams.values()].reduce((sum, { next }) => sum + next, 0)
  const why = `the command ended, and wrote ${String(seen)} bytes, more than a program is given; have it write them to a file, and read the part you need`
  return { failure: { kind: 'ungiven', why, read: null } }
}

export async function collectProcess(
  handle: ProcessHandle,
  signal: AbortSignal,
  maximum: number,
  {
    stage = null,
    program = false,
    tests = new Set(),
  }: Readonly<{
    stage?: OutputStage | null
    program?: boolean
    /** The test programs the command runs: of no others it says what the tests came to. */
    tests?: ReadonlySet<TestRunner>
  }> = {},
): Promise<Answer> {
  const result = handle.result.catch(() => undefined)
  const streams = new Map<Stream, StreamState>()
  let stop: Promise<'confirmed' | 'unconfirmed'> | undefined
  const cancel = () => {
    stop ??= handle.stop('forced').catch(() => 'unconfirmed')
  }
  signal.addEventListener('abort', cancel, { once: true })
  if (signal.aborted) cancel()
  try {
    const readFailure = await drainOutput(handle, streams, { maximum, stage, tests })
    const outcome = await result
    const why = neverBegan(outcome)
    if (why !== undefined) return { failure: { kind: 'reported', text: `${NOT_BEGUN} ${why}` } }
    const stopped = stop === undefined ? 'not-requested' : await stop
    const staged = stage === null ? '' : await stage.finish()
    const status =
      outcome?.kind === 'completed' && !readFailure && !signal.aborted ? 'done' : 'unknown'
    const named = status === 'done' ? processLeft(handle, outcome) : processNamed(handle)
    const printed = [...streams.values()].map(({ text }) => text.render(PRINTED_BYTES)).join('\n')
    const head = `${status}${named} output_mode=${handle.outputMode} stop=${stopped}\n${outcomeText(outcome, printed)}${readFailure ? '\noutput_reader=unknown' : ''}\n${staged}`
    const written = [...streams.values()].reduce((sum, { text }) => sum + text.bytes, 0)
    const metadata = utf8Length(head) + written > maximum ? `${head}${CUT}` : head
    const allowance = Math.max(0, maximum - utf8Length(metadata))
    const sections = [...streams.entries()]
    const between = betweenOf(outcome)
    const parts = sections.length + (between === undefined ? 0 : 1)
    const baseShare = Math.max(0, Math.floor(allowance / Math.max(1, parts)))
    const prefix = between === undefined ? '' : betweenSection(between, baseShare, maximum)
    const budgets = allocateStreamBudgets(sections, Math.max(0, allowance - utf8Length(prefix)))
    const body = sections
      .map(([stream, state]) => {
        const streamBudget = budgets.get(stream) ?? baseShare
        const header = streamHeader(stream, state, streamBudget)
        return header + state.text.render(Math.max(0, streamBudget - utf8Length(header) - 1)) + '\n'
      })
      .join('')
    const text = bounded(metadata + prefix + body, maximum)
    return processAnswer({ outcome, known: status === 'done', text, streams, program })
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
/** What the tests a command ran came to, when all it wrote was seen and one stream alone tells of tests. */
function briefOf(
  outcome: CommandOutcome | undefined,
  streams: ReadonlyMap<Stream, StreamState>,
): string | undefined {
  if (outcome?.kind !== 'completed' || outcome.exit.kind !== 'code') return undefined
  const { output } = outcome
  const counts = output.mode === 'terminal' ? [output.terminal] : [output.stdout, output.stderr]
  const states = [...streams.values()]
  if (counts.some(count => count.discardedBytes > 0) || states.some(state => state.discarded > 0))
    return undefined
  const told = states.map(({ totals }) => totals.over()).filter(totals => totals !== undefined)
  return told.length === 1 ? testsBrief(told[0], outcome.exit.code) : undefined
}
/** What a one-shot run gives a program: its exit and both streams, only when every byte was kept. */
function valueOf(outcome: CommandOutcome | undefined, streams: ReadonlyMap<Stream, StreamState>) {
  if (outcome?.kind !== 'completed' || outcome.output.mode !== 'separate') return undefined
  const { output } = outcome
  const kept = (stream: 'stdout' | 'stderr') => {
    const state = streams.get(stream)
    if (output[stream].discardedBytes > 0 || (state?.discarded ?? 0) > 0) return null
    return state === undefined ? '' : state.text.whole()
  }
  const stdout = kept('stdout')
  const stderr = kept('stderr')
  if (stdout === null || stderr === null) return undefined
  const { exit } = outcome
  return {
    exit_code: exit.kind === 'code' ? exit.code : null,
    signal: exit.kind === 'signal' ? exit.signal : null,
    stdout,
    stderr,
    duration_ms: outcome.durationMs,
  }
}
type Kept = Readonly<{ maximum: number; tests: ReadonlySet<TestRunner> }>
async function drainOutput(
  handle: ProcessHandle,
  streams: Map<Stream, StreamState>,
  { stage, ...kept }: Kept & Readonly<{ stage: OutputStage | null }>,
): Promise<boolean> {
  try {
    for await (const chunk of handle.output) stage?.observe(appendChunk(streams, chunk, kept))
    for (const state of streams.values()) {
      const rest = state.decoder.decode()
      state.text.append(rest)
      state.totals.read(rest)
      stage?.observe(rest)
    }
    return false
  } catch {
    return true
  }
}
/** Keeps a chunk in its stream window and gives back its decoded text. */
function appendChunk(
  streams: Map<Stream, StreamState>,
  chunk: OutputChunk,
  { maximum, tests }: Kept,
): string {
  let state = streams.get(chunk.stream)
  if (state === undefined) {
    state = {
      text: new TextWindow(maximum),
      decoder: new TextDecoder('utf-8', { ignoreBOM: true }),
      next: 0,
      gaps: new TextWindow(maximum),
      discarded: 0,
      totals: new TestTotalsReader(tests),
    }
    streams.set(chunk.stream, state)
  }
  if (chunk.observedOffset !== state.next) {
    state.gaps.append(`${state.next}..${chunk.observedOffset},`)
    state.discarded += Math.max(0, chunk.observedOffset - state.next)
    state.decoder = new TextDecoder('utf-8', { ignoreBOM: true })
  }
  const text = state.decoder.decode(chunk.data, { stream: true })
  state.text.append(text)
  state.totals.read(text)
  state.next = chunk.observedOffset + chunk.data.byteLength
  return text
}
function outcomeText(outcome: CommandOutcome | undefined, printed: string): string {
  if (outcome === undefined) return 'outcome=unknown'
  const ending =
    outcome.kind === 'completed'
      ? `completed exit=${JSON.stringify(outcome.exit)} duration_ms=${outcome.durationMs}`
      : `unknown reason=${outcome.reason} observed_duration_ms=${outcome.observedDurationMs}`
  const summary = outcome.output
  const residue = outcome.kind === 'completed' ? residueLine(outcome.residue) : undefined
  const streams =
    summary.mode === 'terminal'
      ? [['terminal', summary.terminal] as const]
      : [['stdout', summary.stdout] as const, ['stderr', summary.stderr] as const]
  const between = betweenOf(outcome)
  const lines = [
    ...(residue === undefined ? [] : [residue]),
    ...confinementLines(outcome, printed),
    ...streams.map(
      ([name, count]) =>
        `${name} observed_bytes=${count.observedBytes} facility_discarded_bytes=${count.discardedBytes}`,
    ),
    ...(between === undefined
      ? []
      : [
          `between_segments observed_bytes=${between.count.observedBytes} facility_discarded_bytes=${between.count.discardedBytes}`,
        ]),
  ]
  return `${ending}\n${lines.join('\n')}`
}
const processNamed = ({ process }: ProcessHandle): string => ` process=${JSON.stringify(process)}`
/** Names the process of a command that ended while something of it may still run; what is retained is named where it is told. */
function processLeft(handle: ProcessHandle, outcome: CommandOutcome | undefined): string {
  const residue = outcome?.kind === 'completed' ? outcome.residue?.kind : undefined
  return residue === 'stopping' || residue === 'unknown' ? processNamed(handle) : ''
}
function residueLine(residue: ResidueReport | undefined): string | undefined {
  switch (residue?.kind) {
    case undefined:
      return undefined
    case 'none':
      return 'residue=none'
    case 'retained':
      return `residue=retained process=${JSON.stringify(residue.process)} processes=${residue.processes}`
    case 'stopping':
      return `residue=stopping reason=${residue.reason}`
    case 'unknown':
      return 'residue=unknown'
    default: {
      const exhaustive: never = residue
      return exhaustive
    }
  }
}
function betweenOf(outcome: CommandOutcome | undefined): BetweenSegments | undefined {
  const summary = outcome?.output
  if (summary?.mode !== 'terminal' || summary.between === undefined) return undefined
  return summary.between.count.observedBytes > 0 ? summary.between : undefined
}
function betweenSection(between: BetweenSegments, budget: number, maximum: number): string {
  const header = `between_segments facility_discarded_bytes=${between.count.discardedBytes}\n`
  const text = new TextWindow(maximum)
  text.append(new TextDecoder('utf-8', { ignoreBOM: true }).decode(between.data))
  return header + text.render(Math.max(0, budget - utf8Length(header) - 1)) + '\n'
}
