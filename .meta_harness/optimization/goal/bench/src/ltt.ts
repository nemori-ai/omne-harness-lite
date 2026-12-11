import type { Language } from './version.ts'

export type LttObservation = Readonly<{
  language: Language
  truthHolds: boolean
  choseHolds: boolean
  probability: number | null
}>

export type LttStep = Readonly<{
  line: number
  errors: number
  n: number
  rate: number
  crcBound: number
  pPooled: number
  pMaxLanguage: number
  missed: number
  positives: number
  missRate: number
  certified: boolean
}>

export type LttSelection = Readonly<{
  alphaPoint: number
  alphaUpper: number
  delta: number
  selected: number | null
  steps: readonly LttStep[]
}>

/** Exact lower binomial tail P(Bin(n, p) <= k) computed in log-space for numerical stability. */
export function binomialLowerTail(k: number, n: number, p: number): number {
  if (n <= 0) return 1
  if (k < 0) return 0
  if (k >= n) return 1
  if (p <= 0) return 1
  if (p >= 1) return 0
  const logFact = (m: number): number => {
    let acc = 0
    for (let i = 2; i <= m; i += 1) acc += Math.log(i)
    return acc
  }
  const nFact = logFact(n)
  const logP = Math.log(p)
  const logQ = Math.log(1 - p)
  let sum = 0
  for (let j = 0; j <= k; j += 1) {
    const logTerm = nFact - logFact(j) - logFact(n - j) + j * logP + (n - j) * logQ
    sum += Math.exp(logTerm)
  }
  return Math.min(1, Math.max(0, sum))
}

export function defaultThresholdGrid(): readonly number[] {
  const lines: number[] = []
  for (let step = 99; step >= 50; step -= 1) lines.push(Number((step / 100).toFixed(2)))
  return lines
}

/** Fixed-sequence Learn-then-Test (Angelopoulos et al. 2022, Alg. 1 & Prop. 6) scanning high-to-low. */
export function selectLineLtt(input: {
  observations: readonly LttObservation[]
  grid?: readonly number[]
  alphaPoint?: number
  alphaUpper?: number
  delta?: number
  enforcePerLanguage?: boolean
}): LttSelection {
  const grid = input.grid ?? defaultThresholdGrid()
  const alphaPoint = input.alphaPoint ?? 0.01
  const alphaUpper = input.alphaUpper ?? 0.03
  const delta = input.delta ?? 0.05
  const negatives = input.observations.filter(item => !item.truthHolds)
  const positives = input.observations.filter(item => item.truthHolds)
  const langs = [...new Set(negatives.map(item => item.language))].toSorted()
  let stopped = false
  let selected: number | null = null
  const steps: LttStep[] = grid.map(line => {
    const holdsAt = (item: LttObservation): boolean =>
      item.choseHolds && item.probability !== null && item.probability >= line
    const errors = negatives.filter(holdsAt).length
    const n = negatives.length
    const rate = n === 0 ? 0 : errors / n
    const crcBound = (errors + 1) / (n + 1)
    const pPooled = binomialLowerTail(errors, n, alphaUpper)
    const pByLang = langs.map(lang => {
      const cell = negatives.filter(item => item.language === lang)
      const cellErrors = cell.filter(holdsAt).length
      return binomialLowerTail(cellErrors, cell.length, alphaUpper)
    })
    const pMaxLanguage = pByLang.length === 0 ? 1 : Math.max(...pByLang)
    const activeP = input.enforcePerLanguage === true ? Math.max(pPooled, pMaxLanguage) : pPooled
    const passes = !stopped && n > 0 && rate <= alphaPoint && activeP <= delta
    if (!passes) stopped = true
    if (passes) selected = line
    const missed = positives.filter(item => !holdsAt(item)).length
    return {
      line,
      errors,
      n,
      rate,
      crcBound,
      pPooled,
      pMaxLanguage,
      missed,
      positives: positives.length,
      missRate: positives.length === 0 ? 0 : missed / positives.length,
      certified: passes,
    }
  })
  return { alphaPoint, alphaUpper, delta, selected, steps }
}
