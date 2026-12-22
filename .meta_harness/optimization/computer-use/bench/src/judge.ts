import { clusteredDraws, doubt, holm, middle, type Grouped, type Interval } from './statistics.ts'

/** One planned run. The plan is written before anything runs, and every row of it stays in the denominator. */
export type Planned = Readonly<{
  task: string
  family: string
  model: string
  repeat: number
  /** The slices this task belongs to, such as its language. */
  slices: Readonly<Record<string, string>>
}>
export type Result = Readonly<{ task: string; model: string; repeat: number; score: number }>
export type Scored = Planned & Readonly<{ score: number }>

const keyOf = (run: Omit<Result, 'score'>): string =>
  JSON.stringify([run.task, run.model, run.repeat])

function keyed<Row extends Omit<Result, 'score'>>(
  rows: readonly Row[],
  what: string,
): Map<string, Row> {
  const byKey = new Map(rows.map(row => [keyOf(row), row]))
  if (byKey.size !== rows.length) throw new Error(`${what} has the same run twice`)
  return byKey
}

export type Filled = Readonly<{ rows: readonly Scored[]; missing: readonly Planned[] }>

/** Joins results to the plan. A run that never finished scores 0 and is listed; a result outside the plan throws. */
export function fill(plan: readonly Planned[], results: readonly Result[]): Filled {
  const byKey = keyed(results, 'the results')
  const planned = keyed(plan, 'the plan')
  const stray = results.find(row => !planned.has(keyOf(row)))
  if (stray !== undefined) throw new Error(`a result outside the plan: ${keyOf(stray)}`)
  return {
    rows: plan.map(run => ({ ...run, score: byKey.get(keyOf(run))?.score ?? 0 })),
    missing: plan.filter(run => !byKey.has(keyOf(run))),
  }
}

/** What is fixed before the first run. */
export type Rule = Readonly<{
  epsilon: number
  /** Fewer families than this answer `unclear`, whatever the numbers say. */
  families: number
  /** Every one of these models must have run every task. */
  models: readonly string[]
}>

export type Quality = 'better' | 'worse' | 'same' | 'unclear'
export type Compared = Readonly<{
  quality: Quality
  difference: number
  at90: Interval
  at95: Interval
  tasks: number
  families: number
  /** There were too few families to say anything. */
  short: boolean
}>

const mean = (values: readonly number[]): number =>
  values.reduce((total, value) => total + value, 0) / values.length

/** One difference per task: repeats averaged within a model, then models averaged with equal weight. */
function differences(
  base: readonly Scored[],
  candidate: readonly Scored[],
  models: readonly string[],
): readonly Grouped[] {
  const before = keyed(base, 'the base')
  const after = keyed(candidate, 'the candidate')
  if (before.size !== after.size || [...after.keys()].some(key => !before.has(key)))
    throw new Error('the two sides did not run the same plan')
  const paired = candidate.map(row => {
    const old = before.get(keyOf(row))!
    if (old.family !== row.family) throw new Error(`${row.task} has two families`)
    return { ...row, change: row.score - old.score }
  })
  return [...Map.groupBy(paired, row => row.task)].map(([task, own]) => {
    const byModel = Map.groupBy(own, row => row.model)
    if (byModel.size !== models.length || models.some(model => !byModel.has(model)))
      throw new Error(`${task} was not run on exactly the models of the rule`)
    return {
      group: own[0]!.family,
      value: mean([...byModel.values()].map(rows => mean(rows.map(row => row.change)))),
    }
  })
}

/** Candidate minus base on the same runs. `same` needs the whole 90% interval within epsilon. */
export function compare(
  base: readonly Scored[],
  candidate: readonly Scored[],
  rule: Rule,
): Compared {
  const rows = differences(base, candidate, rule.models)
  const draws = clusteredDraws(rows)
  const at90 = middle(draws, 0.9)
  const at95 = middle(draws, 0.95)
  const families = new Set(rows.map(row => row.group)).size
  const short = families < rule.families
  return {
    quality: short ? 'unclear' : qualityOf(at90, at95, rule.epsilon),
    difference: mean(rows.map(row => row.value)),
    at90,
    at95,
    tasks: rows.length,
    families,
    short,
  }
}

function qualityOf(at90: Interval, at95: Interval, epsilon: number): Quality {
  if (at90.low >= -epsilon && at90.high <= epsilon) return 'same'
  if (at95.low > 0) return 'better'
  if (at95.high < 0) return 'worse'
  return 'unclear'
}

/** One model that got worse is enough to keep the present version. A model that did not run throws. */
export function compareByModel(
  base: readonly Scored[],
  candidate: readonly Scored[],
  rule: Rule,
): Readonly<Record<string, Compared>> {
  compare(base, candidate, rule)
  return Object.fromEntries(
    rule.models.map(model => {
      const own = (row: Scored): boolean => row.model === model
      return [model, compare(base.filter(own), candidate.filter(own), { ...rule, models: [model] })]
    }),
  )
}

export type Cell = Compared & Readonly<{ worse: boolean | 'too-few' }>

/** Every value of one slice on its own, corrected for reading them all. One worse cell rules out `same` and `better`. */
export function compareBySlice(
  slice: string,
  base: readonly Scored[],
  candidate: readonly Scored[],
  rule: Rule,
): Readonly<Record<string, Cell>> {
  const valueOf = (row: Scored): string => {
    const value = row.slices[slice]
    if (value === undefined) throw new Error(`${row.task} has no ${slice}`)
    return value
  }
  const values = [...new Set([...base, ...candidate].map(valueOf))].toSorted()
  const cells = values.map(value => {
    const own = (row: Scored): boolean => valueOf(row) === value
    const [before, after] = [base.filter(own), candidate.filter(own)]
    return {
      value,
      compared: compare(before, after, rule),
      doubt: doubt(clusteredDraws(differences(before, after, rule.models))),
    }
  })
  const read = cells.filter(cell => !cell.compared.short)
  const corrected = holm(read.map(cell => cell.doubt))
  return Object.fromEntries(
    cells.map(cell => [
      cell.value,
      {
        ...cell.compared,
        worse: cell.compared.short
          ? ('too-few' as const)
          : cell.compared.difference < 0 && corrected[read.indexOf(cell)]! < 0.05,
      },
    ]),
  )
}
