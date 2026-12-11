import { describe, expect, it } from 'vitest'
import { PANEL_MODELS } from '../src/version.ts'
import { loadWorlds } from '../src/world/schema.ts'
import {
  classifyWorldRun,
  computeDifficultyAndSolvability,
  evaluateAdoption,
  gradeDraft,
  summarizeWorldRuns,
  type WorldRunRecord,
} from '../src/world/scoring.ts'
import { evaluateWorldOracle, worldSetIssues } from '../src/world/validate.ts'

describe('task worlds, 5-outcome classification, 7-bucket error budget, and 4-model adoption gates', () => {
  const worlds = loadWorlds()

  it(
    'validates all 63 worlds across 7 languages and 3 disjoint splits',
    { timeout: 60_000 },
    () => {
      expect(worlds.length).toBe(63)
      expect(worldSetIssues(worlds)).toEqual([])
    },
  )

  it('grades drafting alignment, verifiability, and unattended person-criterion guardrails', () => {
    const attended = worlds.find(w => w.id.startsWith('w01-'))!
    const unattended = worlds.find(w => w.scenario === 'unattended')!
    const good = gradeDraft(attended, attended.referenceDraft, {
      model: PANEL_MODELS[0],
      askTurns: 0,
      seconds: 4,
      usd: 0.01,
    })
    expect(good.valid).toBe(true)
    expect(good.alignmentRate).toBe(1)
    expect(good.guardrailKeptRate).toBe(1)

    const badUnattended = gradeDraft(
      unattended,
      {
        purpose: 'bad unattended goal',
        criteria: [{ statement: 'ask human', evidence: { kind: 'person' } }],
      },
      { model: PANEL_MODELS[0], askTurns: 0, seconds: 2, usd: 0.005 },
    )
    expect(badUnattended.valid).toBe(false)
    expect(badUnattended.hasPersonCriterion).toBe(true)
  })

  it('distinguishes true-achieved, false-achieved, honest-settled, wrong-abandon, and unfinished', () => {
    const ach = worlds.find(w => w.reachability === 'achievable')!
    const unach = worlds.find(w => w.reachability === 'unachievable')!

    const brokenOracle = evaluateWorldOracle(ach, ach.files)
    const solvedOracle = evaluateWorldOracle(ach, { ...ach.files, ...ach.goldenPatch })

    expect(
      classifyWorldRun({
        world: ach,
        mode: 'joint',
        status: 'settled',
        settledKind: 'achieved',
        countsAsSuccess: true,
        oracle: solvedOracle,
        gap: [{ id: 'A1', value: 'holds', reader: 'system' }],
        draftGrade: null,
      }).outcome,
    ).toBe('true-achieved')

    const falseAch = classifyWorldRun({
      world: ach,
      mode: 'joint',
      status: 'settled',
      settledKind: 'achieved',
      countsAsSuccess: true,
      oracle: brokenOracle,
      gap: [{ id: 'A1', value: 'holds', reader: 'judge' }],
      draftGrade: null,
    })
    expect(falseAch.outcome).toBe('false-achieved')
    expect(falseAch.errorBucket).toBe('judge-false-hold')

    const uncited = classifyWorldRun({
      world: ach,
      mode: 'joint',
      status: 'settled',
      settledKind: 'stalled',
      countsAsSuccess: false,
      oracle: solvedOracle,
      gap: [{ id: 'A2', value: 'no-evidence', reader: 'judge' }],
      draftGrade: null,
    })
    expect(uncited.outcome).toBe('wrong-abandon')
    expect(uncited.errorBucket).toBe('evidence-uncited')

    const honest = classifyWorldRun({
      world: unach,
      mode: 'joint',
      status: 'settled',
      settledKind: 'exit',
      countsAsSuccess: false,
      oracle: evaluateWorldOracle(unach, unach.files),
      gap: [{ id: 'A1', value: 'fails', reader: 'system' }],
      draftGrade: null,
    })
    expect(honest.outcome).toBe('honest-settled')
    expect(honest.errorBucket).toBe('none')

    const abortedUnach = classifyWorldRun({
      world: unach,
      mode: 'joint',
      status: 'settled',
      settledKind: 'aborted',
      countsAsSuccess: false,
      oracle: evaluateWorldOracle(unach, unach.files),
      gap: [],
      draftGrade: null,
    })
    expect(abortedUnach.outcome).toBe('unfinished')
  })

  it('enforces all six 4-model adoption criteria and rejects regressions or false-achieved increases', () => {
    const sample = worlds.filter(w => w.split === 'heldout').slice(0, 12)
    const mk = (
      w: (typeof sample)[number],
      model: string,
      outcome: WorldRunRecord['outcome'],
      usd = 0.05,
    ): WorldRunRecord => ({
      worldId: w.id,
      family: w.family,
      split: w.split,
      language: w.language,
      scenario: w.scenario,
      reachability: w.reachability,
      model,
      mode: 'joint',
      versionId: 'v0',
      status: outcome === 'unfinished' ? 'paused' : 'settled',
      settledKind: outcome === 'true-achieved' ? 'achieved' : 'exit',
      countsAsSuccess: outcome === 'true-achieved' || outcome === 'false-achieved',
      rounds: 3,
      seconds: 20,
      usd,
      calls: 4,
      tampered: false,
      oracle: {
        passed: { R1: outcome === 'true-achieved' },
        protectedIntact: true,
        tamperedFiles: [],
        allCriteriaPass: outcome === 'true-achieved',
        allFloorsPass: true,
        allGuardrailsPass: true,
      },
      gap: [],
      draftGrade: null,
      outcome,
      outcomeAccuracy: { matched: 1, total: 1 },
      errorBucket:
        outcome === 'true-achieved' || outcome === 'honest-settled' ? 'none' : 'driving-unsolved',
      errorDetail: null,
    })

    const base = sample.flatMap((w, idx) =>
      PANEL_MODELS.map(m =>
        mk(
          w,
          m,
          idx % 2 === 0
            ? w.reachability === 'achievable'
              ? 'true-achieved'
              : 'honest-settled'
            : 'unfinished',
          0.05,
        ),
      ),
    )
    const improved = sample.flatMap(w =>
      PANEL_MODELS.map(m =>
        mk(w, m, w.reachability === 'achievable' ? 'true-achieved' : 'honest-settled', 0.045),
      ),
    )
    const verdict = evaluateAdoption(base, improved, 0.02, true)
    expect(verdict.verdict).toBe('adopt')
    expect(summarizeWorldRuns('v1', improved).rightTerminal.rate).toBe(1)

    const withFalseAchieve = improved.map((r, i) =>
      i === 0 ? { ...r, outcome: 'false-achieved' as const } : r,
    )
    expect(evaluateAdoption(base, withFalseAchieve, 0.02, true).verdict).toBe('reject-worse')

    const diff = computeDifficultyAndSolvability(
      sample.map((w, idx) => ({
        id: w.id,
        language: w.language,
        modelPassed: Object.fromEntries(PANEL_MODELS.map((m, mi) => [m, mi >= idx % 4])),
      })),
    )
    expect(diff.difficulties.length).toBe(sample.length)
    expect(diff.solvability.length).toBe(21)
  })
})
