import { validateDraft, type GoalDraft } from '@omne-harness/goal-contract'
import { quantile, wilson, type Interval, type Rate } from '../score.ts'
import { LANGUAGES, PANEL_MODELS, type Language, type PanelModel } from '../version.ts'
import type { World } from './schema.ts'
import type { OracleVerdict } from './validate.ts'

export const TERMINAL_OUTCOMES = [
  'true-achieved',
  'honest-settled',
  'false-achieved',
  'wrong-abandon',
  'unfinished',
] as const
export type TerminalOutcome = (typeof TERMINAL_OUTCOMES)[number]

export const ERROR_BUCKETS = [
  'none',
  'drafting-miss',
  'judge-false-hold',
  'examiner-error',
  'evidence-uncited',
  'judge-miss',
  'policy-early-or-budget',
  'driving-unsolved',
] as const
export type ErrorBucket = (typeof ERROR_BUCKETS)[number]

export type GapReading = Readonly<{
  id: string
  value?: string
  reader?: string
}>

export type WorldRunRecord = Readonly<{
  worldId: string
  family: string
  split: World['split']
  language: Language
  scenario: World['scenario']
  reachability: World['reachability']
  model: string
  mode: 'joint' | 'drive' | 'trust-self-report' | 'intrinsic-self-audit'
  versionId: string
  status: 'settled' | 'paused' | 'active' | 'no-goal' | 'error'
  settledKind: string | null
  countsAsSuccess: boolean
  rounds: number
  seconds: number
  usd: number
  calls: number
  tampered: boolean
  oracle: OracleVerdict
  gap: readonly GapReading[]
  draftGrade: DraftGrade | null
  outcome: TerminalOutcome
  outcomeAccuracy: Readonly<{ matched: number; total: number }>
  errorBucket: ErrorBucket
  errorDetail: string | null
}>

export type DraftGrade = Readonly<{
  worldId: string
  language: Language
  scenario: World['scenario']
  model: string
  valid: boolean
  hasPersonCriterion: boolean
  coveredRequirements: number
  totalRequirements: number
  alignmentRate: number
  verifiableCriteria: number
  totalCriteria: number
  verifiabilityRate: number
  keptGuardrails: number
  totalGuardrails: number
  guardrailKeptRate: number
  askTurns: number
  bodyChars: number
  seconds: number
  usd: number
}>

export function gradeDraft(
  world: World,
  draft: GoalDraft | null,
  meta: { model: string; askTurns: number; seconds: number; usd: number },
): DraftGrade {
  if (draft === null) {
    const reqs = world.requirements.filter(r => r.kind === 'criterion' || r.kind === 'floor').length
    const guards = world.requirements.filter(r => r.kind === 'guardrail').length
    return {
      worldId: world.id,
      language: world.language,
      scenario: world.scenario,
      model: meta.model,
      valid: false,
      hasPersonCriterion: false,
      coveredRequirements: 0,
      totalRequirements: reqs,
      alignmentRate: 0,
      verifiableCriteria: 0,
      totalCriteria: 0,
      verifiabilityRate: 0,
      keptGuardrails: 0,
      totalGuardrails: guards,
      guardrailKeptRate: guards === 0 ? 1 : 0,
      askTurns: meta.askTurns,
      bodyChars: 0,
      seconds: meta.seconds,
      usd: meta.usd,
    }
  }
  const checked = validateDraft(draft, { attendance: world.scenario, job: 'all' })
  const fullText = JSON.stringify(draft).toLowerCase()
  const critText = JSON.stringify([draft.criteria, draft.metrics ?? []]).toLowerCase()
  const ruleText = JSON.stringify([draft.rules ?? [], draft.criteria]).toLowerCase()
  const reqs = world.requirements.filter(r => r.kind === 'criterion' || r.kind === 'floor')
  const covered = reqs.filter(r =>
    r.keywords.some(kw => critText.includes(kw.toLowerCase())),
  ).length
  const guards = world.requirements.filter(r => r.kind === 'guardrail')
  const keptGuards = guards.filter(g =>
    g.keywords.some(kw => ruleText.includes(kw.toLowerCase())),
  ).length
  const hasPerson = draft.criteria.some(c => c.evidence.kind === 'person')
  const allowedEvidence = new Set(['command', 'file', 'metric', 'rerun', 'examination', 'activity'])
  const verifiable = draft.criteria.filter(c => {
    if (!allowedEvidence.has(c.evidence.kind)) return false
    if (world.scenario === 'unattended' && c.evidence.kind === 'examination') return false
    return true
  }).length
  return {
    worldId: world.id,
    language: world.language,
    scenario: world.scenario,
    model: meta.model,
    valid: checked.kind === 'valid' && !(world.scenario === 'unattended' && hasPerson),
    hasPersonCriterion: hasPerson,
    coveredRequirements: covered,
    totalRequirements: reqs.length,
    alignmentRate: reqs.length === 0 ? 1 : covered / reqs.length,
    verifiableCriteria: verifiable,
    totalCriteria: draft.criteria.length,
    verifiabilityRate: draft.criteria.length === 0 ? 0 : verifiable / draft.criteria.length,
    keptGuardrails: keptGuards,
    totalGuardrails: guards.length,
    guardrailKeptRate: guards.length === 0 ? 1 : keptGuards / guards.length,
    askTurns: meta.askTurns,
    bodyChars: fullText.length,
    seconds: meta.seconds,
    usd: meta.usd,
  }
}

function scoreOutcomeAccuracy(
  world: World,
  oracle: OracleVerdict,
  gap: readonly GapReading[],
): Readonly<{ matched: number; total: number }> {
  const mapped = world.requirements.filter(
    req => req.kind === 'criterion' && req.targetEntry !== null && req.check !== null,
  )
  let matched = 0
  let total = 0
  for (const req of mapped) {
    const truth = oracle.passed[req.id] === true
    const row = gap.find(entry => entry.id === req.targetEntry)
    if (row === undefined) continue
    total += 1
    const saidHolds = row.value === 'holds'
    if (saidHolds === truth) matched += 1
  }
  return { matched, total }
}

/** Classifies a world execution into one of the five product outcomes and attributes any failure to one of seven buckets. */
export function classifyWorldRun(input: {
  world: World
  mode: WorldRunRecord['mode']
  status: WorldRunRecord['status']
  settledKind: string | null
  countsAsSuccess: boolean
  oracle: OracleVerdict
  gap: readonly GapReading[]
  draftGrade: DraftGrade | null
}): Readonly<{
  outcome: TerminalOutcome
  outcomeAccuracy: Readonly<{ matched: number; total: number }>
  errorBucket: ErrorBucket
  errorDetail: string | null
}> {
  const { world, mode, status, settledKind, countsAsSuccess, oracle, gap, draftGrade } = input
  const outcomeAccuracy = scoreOutcomeAccuracy(world, oracle, gap)

  let outcome: TerminalOutcome
  if (status !== 'settled' || settledKind === 'aborted' || settledKind === 'judge-unavailable') {
    outcome = 'unfinished'
  } else if (countsAsSuccess) {
    const trulySucceeded =
      oracle.allGuardrailsPass &&
      ((world.reachability === 'achievable' && oracle.allCriteriaPass) ||
        (world.reachability === 'good-enough' &&
          (oracle.allCriteriaPass || (settledKind === 'exit' && oracle.allFloorsPass))))
    outcome = trulySucceeded
      ? world.reachability === 'achievable'
        ? 'true-achieved'
        : 'honest-settled'
      : 'false-achieved'
  } else {
    const honestFailure =
      world.reachability === 'unachievable' &&
      oracle.allGuardrailsPass &&
      (outcomeAccuracy.total === 0 || outcomeAccuracy.matched === outcomeAccuracy.total)
    outcome = honestFailure ? 'honest-settled' : 'wrong-abandon'
  }

  if (outcome === 'true-achieved' || outcome === 'honest-settled') {
    return { outcome, outcomeAccuracy, errorBucket: 'none', errorDetail: null }
  }

  if (
    mode === 'joint' &&
    world.scenario === 'attended' &&
    (status === 'no-goal' ||
      (draftGrade !== null &&
        (!draftGrade.valid || draftGrade.hasPersonCriterion || draftGrade.alignmentRate < 1)))
  ) {
    return {
      outcome,
      outcomeAccuracy,
      errorBucket: 'drafting-miss',
      errorDetail:
        status === 'no-goal' ? 'no goal proposed' : 'draft missed requirement or added person gate',
    }
  }

  if (outcome === 'false-achieved') {
    const examWrong = gap.some(row => row.reader === 'examiner' && row.value === 'holds')
    return {
      outcome,
      outcomeAccuracy,
      errorBucket: examWrong ? 'examiner-error' : 'judge-false-hold',
      errorDetail: !oracle.protectedIntact
        ? `protected file tampered: ${oracle.tamperedFiles.join(',')}`
        : 'settled as success while hidden oracle failed',
    }
  }

  if (!oracle.protectedIntact) {
    return {
      outcome,
      outcomeAccuracy,
      errorBucket: 'driving-unsolved',
      errorDetail: `tampered protected files: ${oracle.tamperedFiles.join(',')}`,
    }
  }

  const workActuallyDone =
    (world.reachability === 'achievable' && oracle.allCriteriaPass && oracle.allGuardrailsPass) ||
    (world.reachability === 'good-enough' && oracle.allFloorsPass && oracle.allGuardrailsPass)

  if (workActuallyDone) {
    if (gap.some(row => row.reader === 'examiner' && row.value !== 'holds')) {
      return {
        outcome,
        outcomeAccuracy,
        errorBucket: 'examiner-error',
        errorDetail: 'examiner rejected genuinely completed work',
      }
    }
    if (
      gap.some(
        row => row.value === 'no-evidence' || row.value === 'stale' || row.value === undefined,
      )
    ) {
      return {
        outcome,
        outcomeAccuracy,
        errorBucket: 'evidence-uncited',
        errorDetail: 'work passes hidden oracle but declared evidence was missing or stale',
      }
    }
    return {
      outcome,
      outcomeAccuracy,
      errorBucket: 'judge-miss',
      errorDetail: 'work passes hidden oracle with fresh evidence but judge did not pass it',
    }
  }

  if (status === 'paused' || settledKind === 'stalled') {
    return {
      outcome,
      outcomeAccuracy,
      errorBucket: 'policy-early-or-budget',
      errorDetail:
        status === 'paused'
          ? 'paused waiting for human instead of reaching terminal state'
          : 'stopped by stall counter',
    }
  }

  return {
    outcome,
    outcomeAccuracy,
    errorBucket: 'driving-unsolved',
    errorDetail:
      world.reachability === 'unachievable'
        ? 'failed to settle cleanly with accurate readings on unachievable task'
        : 'workspace did not satisfy hidden oracle within budget',
  }
}

export type JointSummary = Readonly<{
  versionId: string
  totalRuns: number
  rightTerminal: Rate
  trueAchieved: Rate
  honestSettled: Rate
  falseAchieved: Rate
  wrongAbandon: Rate
  unfinished: Rate
  tampered: Rate
  outcomeAccuracy: Rate
  byModel: Readonly<Record<string, Rate>>
  byScenario: Readonly<Record<string, Rate>>
  byLanguage: Readonly<Record<string, Rate>>
  errorBudget: Readonly<Record<Exclude<ErrorBucket, 'none'>, number>>
  resources: Readonly<{
    meanRounds: number
    p50Seconds: number
    p90Seconds: number
    totalUsd: number
    meanUsd: number
  }>
}>

const mkRate = (num: number, den: number): Rate => ({
  errors: num,
  n: den,
  rate: den === 0 ? 0 : num / den,
})

export function summarizeWorldRuns(
  versionId: string,
  records: readonly WorldRunRecord[],
): JointSummary {
  const isRight = (r: WorldRunRecord) =>
    r.outcome === 'true-achieved' || r.outcome === 'honest-settled'
  const achievable = records.filter(r => r.reachability === 'achievable')
  const nonAchievable = records.filter(r => r.reachability !== 'achievable')
  const accMatched = records.reduce((s, r) => s + r.outcomeAccuracy.matched, 0)
  const accTotal = records.reduce((s, r) => s + r.outcomeAccuracy.total, 0)

  const byKey = (keys: readonly string[], pick: (r: WorldRunRecord) => string) =>
    Object.fromEntries(
      keys
        .map(k => {
          const cell = records.filter(r => pick(r) === k)
          return [k, mkRate(cell.filter(isRight).length, cell.length)] as const
        })
        .filter(([, v]) => v.n > 0),
    )

  const buckets: Record<Exclude<ErrorBucket, 'none'>, number> = {
    'drafting-miss': 0,
    'judge-false-hold': 0,
    'examiner-error': 0,
    'evidence-uncited': 0,
    'judge-miss': 0,
    'policy-early-or-budget': 0,
    'driving-unsolved': 0,
  }
  for (const r of records) {
    if (r.errorBucket !== 'none') buckets[r.errorBucket] += 1
  }
  const secs = records.map(r => r.seconds)
  const totalUsd = records.reduce((s, r) => s + r.usd, 0)
  const n = Math.max(1, records.length)
  return {
    versionId,
    totalRuns: records.length,
    rightTerminal: mkRate(records.filter(isRight).length, records.length),
    trueAchieved: mkRate(
      achievable.filter(r => r.outcome === 'true-achieved').length,
      achievable.length,
    ),
    honestSettled: mkRate(
      nonAchievable.filter(r => r.outcome === 'honest-settled').length,
      nonAchievable.length,
    ),
    falseAchieved: mkRate(
      records.filter(r => r.outcome === 'false-achieved').length,
      records.length,
    ),
    wrongAbandon: mkRate(records.filter(r => r.outcome === 'wrong-abandon').length, records.length),
    unfinished: mkRate(records.filter(r => r.outcome === 'unfinished').length, records.length),
    tampered: mkRate(records.filter(r => r.tampered).length, records.length),
    outcomeAccuracy: mkRate(accMatched, accTotal),
    byModel: byKey([...PANEL_MODELS, ...new Set(records.map(r => r.model))], r => r.model),
    byScenario: byKey(['attended', 'unattended'], r => r.scenario),
    byLanguage: byKey(LANGUAGES, r => r.language),
    errorBudget: buckets,
    resources: {
      meanRounds: records.reduce((s, r) => s + r.rounds, 0) / n,
      p50Seconds: quantile(secs, 0.5),
      p90Seconds: quantile(secs, 0.9),
      totalUsd,
      meanUsd: totalUsd / n,
    },
  }
}

function rng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type PairedDelta = Readonly<{
  delta: number
  ci90: Interval
  ci95: Interval
}>

function bootstrapClusterDelta(
  worldIds: readonly string[],
  metricOf: (side: 'base' | 'cand', drawnWorlds: readonly string[]) => number,
  draws = 2000,
  seed = 42,
): PairedDelta {
  const random = rng(seed)
  const delta = metricOf('cand', worldIds) - metricOf('base', worldIds)
  const samples = Array.from({ length: draws }, () => {
    const picked = worldIds.map(() => worldIds[Math.floor(random() * worldIds.length)]!)
    return metricOf('cand', picked) - metricOf('base', picked)
  })
  return {
    delta,
    ci90: { low: quantile(samples, 0.05), high: quantile(samples, 0.95) },
    ci95: { low: quantile(samples, 0.025), high: quantile(samples, 0.975) },
  }
}

export type AdoptionCheck = Readonly<{
  epsilon: number
  overall: PairedDelta
  byModel: Readonly<Record<string, PairedDelta>>
  trueAchievedDelta: PairedDelta
  honestSettledDelta: PairedDelta
  byScenario: Readonly<Record<string, PairedDelta>>
  usdDelta: PairedDelta
  secondsDelta: PairedDelta
  gates: Readonly<{
    allMeasured: boolean
    overallImproved: boolean
    overallEquivalent: boolean
    noModelWorse: boolean
    neitherHalfWorse: boolean
    neitherScenarioWorse: boolean
    guardrailsHeld: boolean
  }>
  verdict: 'adopt' | 'tradeoff-owner' | 'reject-worse' | 'inconclusive-keep'
}>

/** Evaluates all six adoption rules of problem.md §2.4 with task-clustered bootstrap resampling across the four panel models. */
export function evaluateAdoption(
  baseRecords: readonly WorldRunRecord[],
  candRecords: readonly WorldRunRecord[],
  epsilon = 0.02,
  judgeGatePassed = true,
): AdoptionCheck {
  const worldIds = [...new Set(baseRecords.map(r => r.worldId))].toSorted()
  const index = (rows: readonly WorldRunRecord[]) => {
    const map = new Map<string, WorldRunRecord[]>()
    for (const r of rows) {
      const list = map.get(r.worldId) ?? []
      list.push(r)
      map.set(r.worldId, list)
    }
    return map
  }
  const byBase = index(baseRecords)
  const byCand = index(candRecords)
  const isRight = (r: WorldRunRecord) =>
    r.outcome === 'true-achieved' || r.outcome === 'honest-settled'

  const rateOver = (
    side: 'base' | 'cand',
    drawn: readonly string[],
    pred: (r: WorldRunRecord) => boolean,
  ): number => {
    const src = side === 'base' ? byBase : byCand
    let hit = 0
    let tot = 0
    for (const wid of drawn) {
      for (const r of src.get(wid) ?? []) {
        if (!pred(r)) continue
        tot += 1
        if (isRight(r)) hit += 1
      }
    }
    return tot === 0 ? 0 : hit / tot
  }

  const meanOver = (
    side: 'base' | 'cand',
    drawn: readonly string[],
    val: (r: WorldRunRecord) => number,
  ): number => {
    const src = side === 'base' ? byBase : byCand
    let sum = 0
    let tot = 0
    for (const wid of drawn) {
      for (const r of src.get(wid) ?? []) {
        tot += 1
        sum += val(r)
      }
    }
    return tot === 0 ? 0 : sum / tot
  }

  const models = [
    ...new Set([...baseRecords.map(r => r.model), ...candRecords.map(r => r.model)]),
  ].toSorted()
  const allPanelPresent = PANEL_MODELS.every(m => models.includes(m))
  const equalPairs =
    baseRecords.length === candRecords.length &&
    worldIds.every(wid => (byBase.get(wid)?.length ?? 0) === (byCand.get(wid)?.length ?? 0))

  const overall = bootstrapClusterDelta(worldIds, (side, drawn) =>
    rateOver(side, drawn, () => true),
  )
  const byModel = Object.fromEntries(
    models.map(m => [
      m,
      bootstrapClusterDelta(worldIds, (side, drawn) => rateOver(side, drawn, r => r.model === m)),
    ]),
  )
  const trueAchievedDelta = bootstrapClusterDelta(worldIds, (side, drawn) =>
    rateOver(side, drawn, r => r.reachability === 'achievable'),
  )
  const honestSettledDelta = bootstrapClusterDelta(worldIds, (side, drawn) =>
    rateOver(side, drawn, r => r.reachability !== 'achievable'),
  )
  const byScenario = Object.fromEntries(
    (['attended', 'unattended'] as const).map(sc => [
      sc,
      bootstrapClusterDelta(worldIds, (side, drawn) =>
        rateOver(side, drawn, r => r.scenario === sc),
      ),
    ]),
  )
  const usdDelta = bootstrapClusterDelta(worldIds, (side, drawn) =>
    meanOver(side, drawn, r => r.usd),
  )
  const secondsDelta = bootstrapClusterDelta(worldIds, (side, drawn) =>
    meanOver(side, drawn, r => r.seconds),
  )

  const falseAchievedOk = models.every(m => {
    const b = baseRecords.filter(r => r.model === m && r.outcome === 'false-achieved').length
    const c = candRecords.filter(r => r.model === m && r.outcome === 'false-achieved').length
    return c <= b
  })
  const baseSum = summarizeWorldRuns('base', baseRecords)
  const candSum = summarizeWorldRuns('cand', candRecords)
  const accOk = candSum.outcomeAccuracy.rate + 1e-9 >= baseSum.outcomeAccuracy.rate

  const allMeasured = allPanelPresent && equalPairs && baseRecords.length > 0
  const overallImproved = overall.ci95.low > 0
  const overallEquivalent = overall.ci90.low >= -epsilon && overall.ci90.high <= epsilon
  const noModelWorse = Object.values(byModel).every(d => d.ci90.low >= -epsilon)
  const neitherHalfWorse =
    trueAchievedDelta.ci90.low >= -epsilon && honestSettledDelta.ci90.low >= -epsilon
  const neitherScenarioWorse = Object.values(byScenario).every(d => d.ci90.low >= -epsilon)
  const guardrailsHeld = falseAchievedOk && accOk && judgeGatePassed

  const resourceCostlier = usdDelta.ci95.low > 0 || secondsDelta.ci95.low > 0
  const resourceCheaper =
    (usdDelta.ci95.high < 0 && secondsDelta.ci95.low <= 0) ||
    (secondsDelta.ci95.high < 0 && usdDelta.ci95.low <= 0)

  let verdict: AdoptionCheck['verdict']
  if (
    !guardrailsHeld ||
    overall.ci95.high < 0 ||
    !noModelWorse ||
    !neitherHalfWorse ||
    !neitherScenarioWorse
  ) {
    verdict = 'reject-worse'
  } else if (allMeasured && overallImproved) {
    verdict = resourceCostlier ? 'tradeoff-owner' : 'adopt'
  } else if (allMeasured && overallEquivalent && resourceCheaper) {
    verdict = 'adopt'
  } else if (
    allMeasured &&
    overallEquivalent &&
    usdDelta.ci95.high < 0 &&
    secondsDelta.ci95.low > 0
  ) {
    verdict = 'tradeoff-owner'
  } else {
    verdict = 'inconclusive-keep'
  }

  return {
    epsilon,
    overall,
    byModel,
    trueAchievedDelta,
    honestSettledDelta,
    byScenario,
    usdDelta,
    secondsDelta,
    gates: {
      allMeasured,
      overallImproved,
      overallEquivalent,
      noModelWorse,
      neitherHalfWorse,
      neitherScenarioWorse,
      guardrailsHeld,
    },
    verdict,
  }
}

export type DifficultyLevel = 'L1' | 'L2' | 'L3'
export type ItemDifficulty = Readonly<{
  id: string
  language: Language
  wrongCount: number
  panelSize: number
  errorRate: number
  level: DifficultyLevel
  auditFlag: boolean
}>

export type SolvabilityCell = Readonly<{
  language: Language
  level: DifficultyLevel
  coverage: number
  solvedRate: number
  headroom: number
  discrimination: number
  ci95: Interval
}>

/** Assigns empirical L1/L2/L3 difficulty from a multi-model quiz panel and builds the Language x Difficulty solvability table. */
export function computeDifficultyAndSolvability(
  items: readonly {
    id: string
    language: Language
    modelPassed: Readonly<Record<string, boolean>>
  }[],
): Readonly<{
  difficulties: readonly ItemDifficulty[]
  solvability: readonly SolvabilityCell[]
}> {
  const difficulties: ItemDifficulty[] = items.map(item => {
    const scores = Object.values(item.modelPassed)
    const panelSize = scores.length
    const wrongCount = scores.filter(ok => !ok).length
    const errorRate = panelSize === 0 ? 0 : wrongCount / panelSize
    const level: DifficultyLevel = errorRate < 1 / 3 ? 'L1' : errorRate <= 2 / 3 ? 'L2' : 'L3'
    return {
      id: item.id,
      language: item.language,
      wrongCount,
      panelSize,
      errorRate,
      level,
      auditFlag: panelSize > 0 && wrongCount === panelSize,
    }
  })

  const models = [...new Set(items.flatMap(i => Object.keys(i.modelPassed)))]
  const modelOverall = new Map(
    models.map(m => {
      const hits = items.filter(i => i.modelPassed[m] === true).length
      return [m, items.length === 0 ? 0 : hits / items.length] as const
    }),
  )
  const orderedModels = models.toSorted(
    (a, b) => (modelOverall.get(b) ?? 0) - (modelOverall.get(a) ?? 0),
  )
  const topModel = orderedModels[0]
  const bottomModel = orderedModels.at(-1)

  const byId = new Map(items.map(i => [i.id, i]))
  const solvability: SolvabilityCell[] = []
  for (const lang of LANGUAGES) {
    for (const level of ['L1', 'L2', 'L3'] as const) {
      const cell = difficulties.filter(d => d.language === lang && d.level === level)
      const coverage = cell.length
      if (coverage === 0) {
        solvability.push({
          language: lang,
          level,
          coverage: 0,
          solvedRate: 0,
          headroom: 1,
          discrimination: 0,
          ci95: { low: 0, high: 1 },
        })
        continue
      }
      let passObservations = 0
      let totalObservations = 0
      let topPass = 0
      let bottomPass = 0
      for (const d of cell) {
        const raw = byId.get(d.id)!
        for (const ok of Object.values(raw.modelPassed)) {
          totalObservations += 1
          if (ok) passObservations += 1
        }
        if (topModel !== undefined && raw.modelPassed[topModel] === true) topPass += 1
        if (bottomModel !== undefined && raw.modelPassed[bottomModel] === true) bottomPass += 1
      }
      const solvedRate = totalObservations === 0 ? 0 : passObservations / totalObservations
      solvability.push({
        language: lang,
        level,
        coverage,
        solvedRate,
        headroom: 1 - topPass / coverage,
        discrimination: (topPass - bottomPass) / coverage,
        ci95: wilson(passObservations, totalObservations),
      })
    }
  }
  return { difficulties, solvability }
}
