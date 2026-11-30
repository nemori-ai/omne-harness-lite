import {
  catOf,
  filled,
  MAX_INPUT_BYTES,
  readOf,
  writeOf,
  type Call,
  type RoundShape,
} from './script.ts'
import { RUNS_COMMAND, stepsOfShape, WRITES_FILE, type CallKind, type Shape } from './shape.ts'

export const TOKEN_BYTES = 4
export const MAX_BLOCK_BYTES = 200_000
export const MAX_ARGUMENT_BYTES = 60_000
export const MAX_REASONING_BYTES = 60_000
const SUMMARY_BYTES = 16_000
const CLOSING_BYTES = 2

export type Scaled = Readonly<{
  text: number
  reasoning: number
  calls: readonly Readonly<{ kind: CallKind; args: number; result: number }>[]
  input: number
}>

export type Allocation = Readonly<{
  opening: number
  steps: readonly Scaled[]
  clampedBytes: number
}>

type Interval = Readonly<{
  text: number
  reasoning: number
  calls: readonly Readonly<{ kind: CallKind; args: number; result: number }>[]
  input: number
  growth: number | null
}>

const weightOf = (interval: Interval): number =>
  interval.text +
  interval.reasoning +
  interval.input +
  interval.calls.reduce((sum, call) => sum + call.args + call.result, 0)

function middle(values: readonly number[]): number {
  if (values.length === 0) return 1
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)] ?? 1
}

function intervalsOf(shape: Shape): Readonly<{ opening: number; intervals: Interval[] }> {
  const steps = stepsOfShape(shape)
  const compacted = new Set(shape.compactions.map(compaction => compaction.afterStep))
  const arriving = new Map<number, number>()
  let at = 0
  let waiting = 0
  for (const round of shape.rounds) {
    waiting += round.u
    if (round.steps.length === 0) continue
    arriving.set(at, waiting)
    waiting = 0
    at += round.steps.length
  }
  const intervals = steps.map((step, index): Interval => {
    const next = steps[index + 1]
    const known = next !== undefined && !compacted.has(index + 1) && next.in > step.in
    return {
      text: step.a,
      reasoning: step.th,
      calls: step.calls.map(([args, result, , kind]) => ({ kind, args, result })),
      input: arriving.get(index + 1) ?? 0,
      growth: known ? next.in - step.in : null,
    }
  })
  return { opening: arriving.get(0) ?? 0, intervals }
}

function scaledOf(interval: Interval, usual: number): Scaled {
  const weight = weightOf(interval)
  if (weight === 0) {
    const bytes = (interval.growth ?? 0) * TOKEN_BYTES
    const [first, ...rest] = interval.calls
    return first === undefined
      ? { text: bytes, reasoning: 0, calls: [], input: 0 }
      : { text: 0, reasoning: 0, calls: [{ ...first, result: bytes }, ...rest], input: 0 }
  }
  const scale = interval.growth === null ? usual : (interval.growth * TOKEN_BYTES) / weight
  const of = (bytes: number): number => Math.round(bytes * scale)
  return {
    text: of(interval.text),
    reasoning: of(interval.reasoning),
    calls: interval.calls.map(call => ({
      kind: call.kind,
      args: of(call.args),
      result: of(call.result),
    })),
    input: of(interval.input),
  }
}

function within(step: Scaled, spill: number): Readonly<{ step: Scaled; clamped: number }> {
  let clamped = 0
  const cut = (bytes: number, most = MAX_BLOCK_BYTES): number => {
    clamped += Math.max(0, bytes - most)
    return Math.min(bytes, most)
  }
  const [first, ...rest] = step.calls
  const taken =
    first === undefined
      ? { text: step.text + spill, calls: step.calls }
      : { text: step.text, calls: [{ ...first, result: first.result + spill }, ...rest] }
  return {
    step: {
      text: cut(taken.text),
      reasoning: cut(step.reasoning, MAX_REASONING_BYTES),
      calls: taken.calls.map(call => ({
        kind: call.kind,
        args: cut(call.args, MAX_ARGUMENT_BYTES),
        result: cut(call.result),
      })),
      input: step.input,
    },
    clamped,
  }
}

export function allocated(shape: Shape): Allocation {
  const { opening, intervals } = intervalsOf(shape)
  const usual = middle(
    intervals.flatMap(interval =>
      interval.growth === null || weightOf(interval) === 0
        ? []
        : [(interval.growth * TOKEN_BYTES) / weightOf(interval)],
    ),
  )
  let clampedBytes = 0
  let spill = Math.max(0, Math.round(opening * usual) - MAX_INPUT_BYTES)
  const steps = intervals.map(interval => {
    const scaled = scaledOf(interval, usual)
    const cut = within(scaled, spill)
    clampedBytes += cut.clamped
    spill = Math.max(0, scaled.input - MAX_INPUT_BYTES)
    return { ...cut.step, input: Math.min(scaled.input, MAX_INPUT_BYTES) }
  })
  return {
    opening: Math.min(Math.round(opening * usual), MAX_INPUT_BYTES),
    steps,
    clampedBytes: clampedBytes + spill,
  }
}

export type ReplayStep = Readonly<{
  textBytes: number
  reasoningBytes: number
  calls: readonly Readonly<{ kind: CallKind; argsBytes: number; resultBytes: number }>[]
}>

export type ReplayRound = Readonly<{
  inputBytes: number
  steps: readonly ReplayStep[]
  closing: Readonly<{ textBytes: number; reasoningBytes: number }>
}>

export type Replay = Readonly<{
  rounds: readonly ReplayRound[]
  summaryBytes: number
  triggerPercent: number
  clampedBytes: number
}>

function roundOf(inputBytes: number, steps: readonly Scaled[]): ReplayRound {
  const played: ReplayStep[] = []
  let text = 0
  let reasoning = 0
  for (const step of steps) {
    text += step.text
    reasoning += step.reasoning
    if (step.calls.length === 0) continue
    played.push({
      textBytes: text,
      reasoningBytes: reasoning,
      calls: step.calls.map(call => ({
        kind: call.kind,
        argsBytes: call.args,
        resultBytes: call.result,
      })),
    })
    text = 0
    reasoning = 0
  }
  return {
    inputBytes,
    steps: played,
    closing: { textBytes: Math.max(CLOSING_BYTES, text), reasoningBytes: reasoning },
  }
}

export const MOST_TRIGGER = 83
export const LEAST_TRIGGER = 20

export function triggerOf(shape: Shape): number {
  const percent = Math.round((shape.peakContextTokens / Math.max(1, shape.window)) * 100)
  return Math.min(MOST_TRIGGER, Math.max(LEAST_TRIGGER, percent))
}

export function replayOf(shape: Shape, trigger: number = triggerOf(shape)): Replay {
  const given = allocated(shape)
  const rounds: ReplayRound[] = []
  let from = 0
  let input = given.opening
  for (const round of shape.rounds) {
    if (round.steps.length === 0) continue
    const steps = given.steps.slice(from, from + round.steps.length)
    rounds.push(roundOf(input, steps))
    input = steps.at(-1)?.input ?? 0
    from += round.steps.length
  }
  const summaries = shape.compactions.flatMap(compaction =>
    compaction.summaryBytes === undefined ? [] : [compaction.summaryBytes],
  )
  return {
    rounds,
    summaryBytes: summaries.length === 0 ? SUMMARY_BYTES : middle(summaries),
    triggerPercent: trigger,
    clampedBytes: given.clampedBytes,
  }
}

const STEP = 16

export function sizedBytes(bytes: number): number {
  if (bytes <= 1) return 1
  return Math.round(2 ** (Math.round(Math.log2(bytes) * STEP) / STEP))
}

const sizedFile = (bytes: number): string => `sized/${String(sizedBytes(bytes))}.txt`

export type Played = Readonly<{
  rounds: readonly RoundShape[]
  files: Readonly<Record<string, number>>
}>

export function playedOf(replay: Replay): Played {
  const files: Record<string, number> = {}
  const sized = (bytes: number): string => {
    const file = sizedFile(bytes)
    files[file] = sizedBytes(bytes)
    return file
  }
  const callOf = (
    call: ReplayStep['calls'][number],
    round: number,
    step: number,
    order: number,
  ): Call => {
    if (call.kind === WRITES_FILE)
      return writeOf(
        `scratch/r${String(round)}-s${String(step)}-c${String(order)}.txt`,
        filled(Math.max(1, call.argsBytes)),
      )
    if (call.kind === RUNS_COMMAND) return catOf(sized(call.resultBytes), call.argsBytes)
    return readOf(sized(call.resultBytes))
  }
  const rounds = replay.rounds.map((round, at): RoundShape => ({
    steps: round.steps.map((step, index) =>
      step.calls.map((call, order) => callOf(call, at + 1, index + 1, order + 1)),
    ),
    inputBytes: round.inputBytes,
    said: [...round.steps, round.closing].map(said => ({
      textBytes: said.textBytes,
      reasoningBytes: said.reasoningBytes,
    })),
  }))
  return { rounds, files }
}
