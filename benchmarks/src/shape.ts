export const SOURCES = ['omne', 'claude-code', 'codex', 'dsh', 'synthetic'] as const
export type Source = (typeof SOURCES)[number]

export const READS_FILE = 0
export const WRITES_FILE = 1
export const RUNS_COMMAND = 2
export const OTHER = 3
export type CallKind = typeof READS_FILE | typeof WRITES_FILE | typeof RUNS_COMMAND | typeof OTHER

export type ShapeCall = readonly [args: number, result: number, images: number, kind: CallKind]

export type ShapeStep = Readonly<{
  a: number
  th: number
  in: number
  out: number
  calls: readonly ShapeCall[]
}>

export type ShapeRound = Readonly<{ u: number; steps: readonly ShapeStep[] }>

export type ShapeCompaction = Readonly<{
  afterStep: number
  pre: number | null
  post: number | null
  summaryBytes?: number
}>

export type Shape = Readonly<{
  version: 1
  source: Source
  label: string
  window: number
  modelCalls: number
  toolCalls: number
  compactionCount: number
  historyTokens: number
  peakContextTokens: number
  badLines?: number
  rounds: readonly ShapeRound[]
  compactions: readonly ShapeCompaction[]
}>

const LABEL = /^[0-9a-f]{8}$/u

class Refused extends Error {}

const refuse = (at: string, why: string): never => {
  throw new Refused(`shape: ${at} ${why}`)
}

function count(value: unknown, at: string): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0)
    return refuse(at, 'is not a whole number, zero or more')
  return value
}

function record(
  value: unknown,
  at: string,
  keys: readonly string[],
  optional: readonly string[] = [],
): Readonly<Record<string, unknown>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return refuse(at, 'is not an object')
  const given = value as Readonly<Record<string, unknown>>
  for (const key of Object.keys(given))
    if (!keys.includes(key) && !optional.includes(key)) refuse(`${at}.${key}`, 'is not a field')
  for (const key of keys) if (!(key in given)) refuse(`${at}.${key}`, 'is missing')
  return given
}

const list = (value: unknown, at: string): readonly unknown[] =>
  Array.isArray(value) ? (value as readonly unknown[]) : refuse(at, 'is not a list')

function callOf(value: unknown, at: string): ShapeCall {
  const given = list(value, at)
  if (given.length !== 4) refuse(at, 'is not four numbers')
  const kind = count(given[3], `${at}[3]`)
  if (kind > OTHER) refuse(`${at}[3]`, 'is not a kind of call')
  return [
    count(given[0], `${at}[0]`),
    count(given[1], `${at}[1]`),
    count(given[2], `${at}[2]`),
    kind as CallKind,
  ]
}

function stepOf(value: unknown, at: string): ShapeStep {
  const given = record(value, at, ['a', 'th', 'in', 'out', 'calls'])
  return {
    a: count(given['a'], `${at}.a`),
    th: count(given['th'], `${at}.th`),
    in: count(given['in'], `${at}.in`),
    out: count(given['out'], `${at}.out`),
    calls: list(given['calls'], `${at}.calls`).map((call, index) =>
      callOf(call, `${at}.calls[${String(index)}]`),
    ),
  }
}

function roundOf(value: unknown, at: string): ShapeRound {
  const given = record(value, at, ['u', 'steps'])
  return {
    u: count(given['u'], `${at}.u`),
    steps: list(given['steps'], `${at}.steps`).map((step, index) =>
      stepOf(step, `${at}.steps[${String(index)}]`),
    ),
  }
}

const tokens = (value: unknown, at: string): number | null =>
  value === null ? null : count(value, at)

function compactionOf(value: unknown, at: string): ShapeCompaction {
  const given = record(value, at, ['afterStep', 'pre', 'post'], ['summaryBytes'])
  return {
    afterStep: count(given['afterStep'], `${at}.afterStep`),
    pre: tokens(given['pre'], `${at}.pre`),
    post: tokens(given['post'], `${at}.post`),
    ...(given['summaryBytes'] === undefined
      ? {}
      : { summaryBytes: count(given['summaryBytes'], `${at}.summaryBytes`) }),
  }
}

const HEAD = [
  'version',
  'source',
  'label',
  'window',
  'modelCalls',
  'toolCalls',
  'compactionCount',
  'historyTokens',
  'peakContextTokens',
  'rounds',
  'compactions',
]

export function shapeOf(value: unknown): Shape {
  const given = record(value, 'the shape', HEAD, ['badLines'])
  if (given['version'] !== 1) refuse('version', 'is not 1')
  const source = SOURCES.find(one => one === given['source'])
  if (source === undefined) return refuse('source', `is not one of ${SOURCES.join(', ')}`)
  const label = given['label']
  if (typeof label !== 'string' || !LABEL.test(label))
    return refuse('label', 'is not eight hexadecimal digits')
  return {
    version: 1,
    source,
    label,
    window: count(given['window'], 'window'),
    modelCalls: count(given['modelCalls'], 'modelCalls'),
    toolCalls: count(given['toolCalls'], 'toolCalls'),
    compactionCount: count(given['compactionCount'], 'compactionCount'),
    historyTokens: count(given['historyTokens'], 'historyTokens'),
    peakContextTokens: count(given['peakContextTokens'], 'peakContextTokens'),
    ...(given['badLines'] === undefined ? {} : { badLines: count(given['badLines'], 'badLines') }),
    rounds: list(given['rounds'], 'rounds').map((round, index) =>
      roundOf(round, `rounds[${String(index)}]`),
    ),
    compactions: list(given['compactions'], 'compactions').map((compaction, index) =>
      compactionOf(compaction, `compactions[${String(index)}]`),
    ),
  }
}

export const stepsOfShape = (shape: Shape): readonly ShapeStep[] =>
  shape.rounds.flatMap(round => round.steps)

export function historyTokensOf(shape: Shape): number {
  const steps = stepsOfShape(shape)
  const bounds = [...shape.compactions.map(compaction => compaction.afterStep), steps.length]
  let from = 0
  let total = 0
  for (const to of bounds) {
    const peak = steps.slice(from, to).reduce((most, step) => Math.max(most, step.in), 0)
    total += peak
    from = to
  }
  return total
}
