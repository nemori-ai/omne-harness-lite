import { clusteredMean, type Interval } from './statistics.ts'

/** One planned run. The plan is written before anything runs, and every row of it stays in the denominator. */
export type Planned = Readonly<{ task: string; family: string; model: string; repeat: number }>
export type Scored = Planned & Readonly<{ score: number }>

const keyOf = (run: Planned): string => JSON.stringify([run.task, run.model, run.repeat])

export type Filled = Readonly<{ rows: readonly Scored[]; missing: readonly Planned[] }>

/** Joins results to the plan. A run that never finished scores 0 and is listed; a result outside the plan throws. */
export function fill(plan: readonly Planned[], results: readonly Scored[]): Filled {
  const byKey = new Map(results.map(row => [keyOf(row), row]))
  if (byKey.size !== results.length) throw new Error('the same run has two results')
  const planned = new Set(plan.map(keyOf))
  if (planned.size !== plan.length) throw new Error('the plan lists a run twice')
  const stray = results.find(row => !planned.has(keyOf(row)))
  if (stray !== undefined) throw new Error(`a result outside the plan: ${keyOf(stray)}`)
  return {
    rows: plan.map(run => byKey.get(keyOf(run)) ?? { ...run, score: 0 }),
    missing: plan.filter(run => !byKey.has(keyOf(run))),
  }
}

export type Quality = 'better' | 'worse' | 'same' | 'unclear'
export type Compared = Readonly<{
  quality: Quality
  difference: number
  at90: Interval
  at95: Interval
  pairs: number
}>

/** Candidate minus base on the same runs. `same` needs the whole 90% interval within epsilon. */
export function compare(
  base: readonly Scored[],
  candidate: readonly Scored[],
  epsilon: number,
): Compared {
  const before = new Map(base.map(row => [keyOf(row), row.score]))
  if (before.size !== candidate.length || candidate.some(row => !before.has(keyOf(row))))
    throw new Error('the two sides did not run the same plan')
  const rows = candidate.map(row => ({
    group: row.family,
    value: row.score - before.get(keyOf(row))!,
  }))
  const at90 = clusteredMean(rows, 0.9)
  const at95 = clusteredMean(rows, 0.95)
  return {
    quality: qualityOf(at90, at95, epsilon),
    difference: rows.reduce((total, row) => total + row.value, 0) / rows.length,
    at90,
    at95,
    pairs: rows.length,
  }
}

function qualityOf(at90: Interval, at95: Interval, epsilon: number): Quality {
  if (at90.low >= -epsilon && at90.high <= epsilon) return 'same'
  if (at95.low > 0) return 'better'
  if (at95.high < 0) return 'worse'
  return 'unclear'
}

/** The comparison inside each model. One model that got worse is enough to keep the present version. */
export function compareByModel(
  base: readonly Scored[],
  candidate: readonly Scored[],
  epsilon: number,
): Readonly<Record<string, Compared>> {
  const models = [...new Set(candidate.map(row => row.model))].toSorted()
  return Object.fromEntries(
    models.map(model => [
      model,
      compare(
        base.filter(row => row.model === model),
        candidate.filter(row => row.model === model),
        epsilon,
      ),
    ]),
  )
}
