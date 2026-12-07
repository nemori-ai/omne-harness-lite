import {
  historyTokensOf,
  OTHER,
  READS_FILE,
  RUNS_COMMAND,
  WRITES_FILE,
  type CallKind,
  type Shape,
  type ShapeCall,
  type ShapeCompaction,
  type ShapeRound,
  type ShapeStep,
} from './shape.ts'

export type Synthetic = Readonly<{
  seed: number
  stretches: number
  window: number
  start: number
  floor: number
  bytesAToken: number
}>

const DUE = 0.83
const SUMMARY_BYTES = 2000

function drawn(seed: number): (below: number) => number {
  let state = (seed * 2654435761 + 1) >>> 0
  return below => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state % below
  }
}

const KINDS: readonly (readonly [CallKind, number])[] = [
  [RUNS_COMMAND, 55],
  [WRITES_FILE, 25],
  [READS_FILE, 12],
  [OTHER, 8],
]

function kindOf(next: (below: number) => number): CallKind {
  let left = next(100)
  for (const [kind, share] of KINDS) {
    if (left < share) return kind
    left -= share
  }
  return OTHER
}

const skewed = (next: (below: number) => number, usual: number, most: number): number =>
  next(10) === 0 ? usual + next(most - usual) : 1 + next(usual * 2)

function callOf(next: (below: number) => number): ShapeCall {
  const kind = kindOf(next)
  return [
    kind === WRITES_FILE ? skewed(next, 1500, 12_000) : skewed(next, 400, 3000),
    kind === WRITES_FILE ? 60 + next(200) : skewed(next, 900, 15_000),
    0,
    kind,
  ]
}

const bytesOf = (step: Omit<ShapeStep, 'in' | 'out'>): number =>
  step.a + step.th + step.calls.reduce((sum, call) => sum + call[0] + call[1], 0)

export function syntheticShape(given: Synthetic): Shape {
  const next = drawn(given.seed)
  const due = Math.floor(given.window * DUE)
  const tokensOf = (bytes: number): number => Math.ceil(bytes / given.bytesAToken)
  const rounds: ShapeRound[] = []
  const compactions: ShapeCompaction[] = []
  let context = given.start
  let made = 0
  let peak = 0
  const taken = (more: number): number => {
    if (context + more > due) {
      compactions.push({
        afterStep: made,
        pre: context,
        post: given.floor,
        summaryBytes: SUMMARY_BYTES,
      })
      context = given.floor
    }
    const at = context
    context += more
    peak = Math.max(peak, at)
    made += 1
    return at
  }
  const round = (): void => {
    const input = 100 + next(700)
    context += tokensOf(input)
    const steps: ShapeStep[] = []
    const length = next(8) === 0 ? 8 + next(10) : 1 + next(7)
    for (let index = 0; index < length; index += 1) {
      const calls = Array.from({ length: [1, 1, 1, 1, 1, 1, 1, 2, 2, 3][next(10)] ?? 1 }, () =>
        callOf(next),
      )
      const said = { a: next(4) === 0 ? 50 + next(250) : 0, th: 300 + next(2400), calls }
      steps.push({ ...said, in: taken(tokensOf(bytesOf(said))), out: 0 })
    }
    const closing = { a: 80 + next(600), th: 200 + next(900), calls: [] }
    steps.push({ ...closing, in: taken(tokensOf(bytesOf(closing))), out: 0 })
    rounds.push({ u: input, steps })
  }
  while (compactions.length < given.stretches - 1) round()
  round()
  const steps = rounds.flatMap(one => one.steps)
  const shape: Shape = {
    version: 1,
    source: 'synthetic',
    label: given.seed.toString(16).padStart(8, '0').slice(-8),
    window: given.window,
    modelCalls: steps.length,
    toolCalls: steps.reduce((sum, step) => sum + step.calls.length, 0),
    compactionCount: compactions.length,
    historyTokens: 0,
    peakContextTokens: peak,
    rounds,
    compactions,
  }
  return { ...shape, historyTokens: historyTokensOf(shape) }
}
