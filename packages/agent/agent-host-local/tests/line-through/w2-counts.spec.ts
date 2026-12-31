// @module-tag slow
import { mkdirSync, writeFileSync } from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import { replyText, toolCallBlock, openW2World, type W2World } from './w2-world.ts'
import {
  PARTS_HANDLER,
  partsReadsOf,
  partsTextOf,
  type PartsRoundReads,
  type RoundCount,
} from './w2-measure.ts'
import { intakeAccess } from './world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const OUT = new URL('../../../../../tmp/line-session-run/w2/C-JOINT/short/', import.meta.url)
const RUN = { rounds: 20, window: 6, earlyFrom: 4, timeout: 300_000 }
const MAX_ROUNDS = RUN.rounds
const WINDOW = RUN.window
const EARLY_FROM = RUN.earlyFrom
const WINDOWS = `rounds ${String(MAX_ROUNDS - WINDOW + 1)}-${String(MAX_ROUNDS)} equal those of rounds ${String(EARLY_FROM + 1)}-${String(EARLY_FROM + WINDOW)}`
const stable = ({
  round: _round,
  storageRollbacks: _rollbacks,
  ad02Refused: _refused,
  maxCommitBytes: _maxCommit,
  maxReadBytes: _maxRead,
  storageCommitBytes: _commitBytes,
  ad02Commits: _ad02Commits,
  storageCommitTotal: _commitTotal,
  storageCommits: _commits,
  storageReads: { [PARTS_HANDLER]: _partsCalls, ...reads },
  storageReadRows,
  ...rest
}: RoundCount) => ({
  ...rest,
  storageReads: untimed(reads),
  storageReadRows: untimed(storageReadRows),
})

type Counted = Readonly<{ name: string; of: (count: RoundCount) => number }>

const commitsOf = (participant: string): Counted => ({
  name: `storageCommits.${participant}`,
  of: count => count.storageCommits[participant] ?? 0,
})
const readsOf = (handler: string): Counted => ({
  name: `storageReads.${handler}`,
  of: count => count.storageReads[handler] ?? 0,
})
const readRowsOf = (handler: string): Counted => ({
  name: `storageReadRows.${handler}`,
  of: count => count.storageReadRows[handler] ?? 0,
})

const SESSION_COMMITS: readonly string[] = ['session', 'session-ordinary-basis']
const OPEN_ITEMS = 'execution-record.open-items'
/** What a round does once more, or not, as its steps interleave: one apart between any two rounds, no more. */
const ONE_APART: readonly Counted[] = [...SESSION_COMMITS.map(commitsOf), readsOf(OPEN_ITEMS)]

function offBound(rounds: readonly RoundCount[]): string[] {
  return ONE_APART.flatMap(({ name, of }) => {
    const largest = Math.max(...rounds.map(of))
    return rounds.flatMap(count =>
      largest - of(count) > 1
        ? [`round ${String(count.round)}: ${name} ${String(of(count))}, largest ${String(largest)}`]
        : [],
    )
  })
}

const SHIFTING_READS: readonly string[] = [
  'session.calls-left',
  'execution-record.items',
  'execution-record.blob',
  OPEN_ITEMS,
]

function shiftingCounts(rounds: readonly RoundCount[]): Counted[] {
  const participants = new Set(rounds.flatMap(count => Object.keys(count.storageCommits)))
  return [
    ...[...participants]
      .filter(participant => !SESSION_COMMITS.includes(participant))
      .map(commitsOf),
    ...SHIFTING_READS.flatMap(handler => [readsOf(handler), readRowsOf(handler)]),
  ]
}

function shiftingGrows(early: readonly RoundCount[], late: readonly RoundCount[]): string[] {
  return shiftingCounts([...early, ...late]).flatMap(({ name, of }) => {
    const highestEarly = Math.max(...early.map(of))
    const lowestLate = Math.min(...late.map(of))
    return lowestLate > highestEarly
      ? [
          `${name}: every late round above the early highest ${String(highestEarly)}, the late lowest ${String(lowestLate)}`,
        ]
      : []
  })
}

const earlyOf = (completed: readonly RoundCount[]) =>
  completed.slice(EARLY_FROM, EARLY_FROM + WINDOW)
const lateOf = (completed: readonly RoundCount[]) => completed.slice(-WINDOW)
const windowsOf = (completed: readonly RoundCount[]) => [
  ...earlyOf(completed),
  ...lateOf(completed),
]

const TIMED_HANDLERS: readonly string[] = [
  'session.work',
  'session.work-index',
  'session.work-reads',
  'session.work-version',
  'session.history',
  'session.history-root',
  'execution-record.events',
]

const untimed = (counts: Readonly<Record<string, number>>): Record<string, number> =>
  Object.fromEntries(
    Object.entries(counts).filter(
      ([handler]) => !TIMED_HANDLERS.includes(handler) && !SHIFTING_READS.includes(handler),
    ),
  )

type Shape = 'tool' | 'plain'

const AD02_READS: Readonly<Record<Shape, number>> = { plain: 19, tool: 46 }

function partsOverBound(
  shape: Shape,
  table: readonly RoundCount[],
  parts: readonly PartsRoundReads[],
): string[] {
  const over: string[] = []
  for (const count of table.slice(1)) {
    const calls = count.storageReads[PARTS_HANDLER] ?? 0
    const { catchUpPages } = partsReadsOf(parts.find(item => item.round === count.round))
    if (calls > AD02_READS[shape] + catchUpPages)
      over.push(
        `round ${count.round}: ${calls} parts calls, bound ${AD02_READS[shape]} + ${catchUpPages}`,
      )
  }
  return over
}

function scriptOf(shape: Shape) {
  return (a: { index: number }) =>
    shape === 'tool' && a.index % 2 === 0
      ? { parts: [toolCallBlock(`tc-${a.index}`)], reason: 'tool-suggestions' as const }
      : { parts: [replyText(`r${a.index}`, 'a fixed reply')], reason: 'stop' as const }
}

const sum = (table: Readonly<Record<string, number>>, prefix: string): number =>
  Object.entries(table)
    .filter(([handler]) => handler.startsWith(prefix))
    .reduce((total, [, value]) => total + value, 0)

const CURVE = [
  'er_read_rows',
  'session_snapshot_bytes',
  'write_bytes',
  'er_read_bytes',
  'parts_text',
] as const
type CurveColumn = (typeof CURVE)[number]

function curveRows(table: readonly RoundCount[], parts: readonly PartsRoundReads[]): number[][] {
  return table.map(count => [
    count.round,
    sum(count.storageReadRows, 'execution-record.'),
    count.maxReadBytes['session.work'] ?? 0,
    count.storageCommitBytes,
    sum(count.maxReadBytes, 'execution-record.'),
    partsTextOf(parts.find(item => item.round === count.round)),
  ])
}

function curveOf(rows: readonly number[][]): string {
  return `${['round', ...CURVE].join(',')}\n${rows.map(row => row.join(',')).join('\n')}\n`
}

const mean = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0) / Math.max(1, values.length)

function growthOf(rows: readonly number[][]): Record<CurveColumn, number> {
  const later = rows.slice(1)
  const x = later.map(row => row[0] ?? 0)
  const meanX = mean(x)
  const spread = x.reduce((total, value) => total + (value - meanX) ** 2, 0)
  const slope = (column: number): number => {
    const y = later.map(row => row[column] ?? 0)
    const meanY = mean(y)
    const joint = x.reduce(
      (total, value, at) => total + (value - meanX) * ((y[at] ?? 0) - meanY),
      0,
    )
    return spread === 0 ? 0 : Math.round((joint / spread) * 10) / 10
  }
  return Object.fromEntries(CURVE.map((name, at) => [name, slope(at + 1)])) as Record<
    CurveColumn,
    number
  >
}

async function runToLimit(shape: Shape, w: W2World) {
  const events = w.startRecording()
  await w.createSession(`j6-${shape}`)
  let failed: number | null = null
  try {
    for (let round = 1; round <= MAX_ROUNDS; round += 1) {
      const ended = await w.runRound(round, 'one fixed question', 60_000, 'settled').then(
        () => true,
        () => false,
      )
      if (!ended) {
        failed = round
        break
      }
    }
  } finally {
    const table = w.counters.rounds
    const curve = curveRows(table, w.counters.partsRounds)
    const growth = growthOf(curve)
    mkdirSync(OUT, { recursive: true })
    writeFileSync(new URL(`counts-${shape}.json`, OUT), JSON.stringify(table, null, 1))
    writeFileSync(new URL(`j6-curve-${shape}.csv`, OUT), curveOf(curve))
    writeFileSync(new URL(`j6-growth-${shape}.json`, OUT), JSON.stringify(growth, null, 1))
    console.log(`J6-CURVE ${shape}\n${curveOf(curve)}J6-GROWTH ${shape} ${JSON.stringify(growth)}`)
    writeFileSync(new URL(`e9-events-${shape}.jsonl`, OUT), events.lines())
    writeFileSync(
      new URL(`j6-limit-${shape}.json`, OUT),
      JSON.stringify(
        {
          shape,
          completed: failed === null ? table.length : failed - 1,
          failedRound: failed,
          refusedReads: w.counters.refusedReads.slice(0, 3),
          receivedFailures: w.receivedFailures.slice(-3),
          errors: w.errors.slice(-3),
          warnings: w.warnings.slice(-5),
          readWorkAfter: await w.probe
            .readWork(intakeAccess)
            .then(answer => ('failure' in answer ? answer.failure : 'ok'))
            .catch((error: unknown) => ({ threw: String(error) })),
          lastToolPush: await Promise.race([
            w.toolPushes.at(-1)?.then(
              value => value,
              (error: unknown) => ({ rejected: String(error) }),
            ) ?? 'none',
            new Promise(resolve => setTimeout(() => resolve('pending'), 200)),
          ]),
        },
        null,
        1,
      ),
    )
  }
  return {
    completed: failed === null ? [...w.counters.rounds] : w.counters.rounds.slice(0, -1),
    failed,
  }
}

describe('J6: fixed round counts', () => {
  it(
    `J6 plain shape: ${String(MAX_ROUNDS)} rounds, the counts of ${WINDOWS}`,
    { timeout: RUN.timeout },
    async () => {
      const w = await openW2World({
        earlier: 'session',
        receiverRecords: 1200,
        model: scriptOf('plain'),
      })
      worlds.push(w)
      const { completed } = await runToLimit('plain', w)
      expect(completed.length).toBe(MAX_ROUNDS)

      for (const count of completed)
        expect(count).toMatchObject({ modelReceives: 1, toolReceives: 0 })
      expect(partsOverBound('plain', completed, w.counters.partsRounds)).toEqual([])
      expect(offBound(windowsOf(completed))).toEqual([])
      expect(shiftingGrows(earlyOf(completed), lateOf(completed))).toEqual([])
      expect(lateOf(completed).map(stable)).toEqual(earlyOf(completed).map(stable))
    },
  )

  it(
    `J6 tool shape: ${String(MAX_ROUNDS)} rounds, two Model results and one Tool result each round, the counts of ${WINDOWS}`,
    { timeout: RUN.timeout },
    async () => {
      const w = await openW2World({
        earlier: 'session',
        receiverRecords: 1200,
        model: scriptOf('tool'),
      })
      worlds.push(w)
      const { completed } = await runToLimit('tool', w)
      expect(completed.length).toBe(MAX_ROUNDS)
      for (const count of completed)
        expect(count).toMatchObject({
          modelRequests: 2,
          toolInvokes: 1,
          modelReceives: 2,
          toolReceives: 1,
        })
      expect(partsOverBound('tool', completed, w.counters.partsRounds)).toEqual([])
      expect(offBound(windowsOf(completed))).toEqual([])
      expect(shiftingGrows(earlyOf(completed), lateOf(completed))).toEqual([])
      expect(lateOf(completed).map(stable)).toEqual(earlyOf(completed).map(stable))
    },
  )
})
