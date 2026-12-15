#!/usr/bin/env node
// Joint multi-objective Pareto arbiter for live-delegation x live-hangup (including dual-labeled doorknob reversals).
// Enforces protocol 3.2 across BOTH topics simultaneously: neither topic's quality, Holm slice guard, replyCut gate,
// nor dual-labeled doorknob reversal safety may degrade, and at least one quality or latency/resource metric must
// strictly improve without conflicting resource regressions.
import { readFileSync, writeFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

export const BUDGET_CEIL_USD = 300.0

export function evaluateJointVerdict({ delegation = null, hangup = null, doorknob = null }) {
  if (delegation === null && hangup === null)
    throw new Error('at least one of delegation or hangup comparison must be supplied')

  const reasons = []
  let delegQuality = 'untested'
  let delegResourceSaves = false
  let delegResourceCosts = false
  if (delegation !== null) {
    if (delegation.quality?.worse || !delegation.quality?.sliceGuardHolds) {
      delegQuality = 'worse'
      reasons.push(
        `live-delegation degraded (worse=${Boolean(delegation.quality?.worse)}, sliceGuard=${Boolean(delegation.quality?.sliceGuardHolds)})`,
      )
    } else if (delegation.quality?.better) {
      delegQuality = 'better'
    } else if (delegation.quality?.equivalent) {
      delegQuality = 'equivalent'
    } else {
      delegQuality = 'inconclusive'
      reasons.push('live-delegation quality inconclusive outside TOST band')
    }
    const lat = delegation.overall?.delegationMsMean?.ci95 ?? [null, null]
    const cost = delegation.overall?.dollarsPer100Turns?.ci95 ?? [null, null]
    if ((lat[1] !== null && lat[1] < 0) || (cost[1] !== null && cost[1] < 0))
      delegResourceSaves = true
    if ((lat[0] !== null && lat[0] > 0) || (cost[0] !== null && cost[0] > 0))
      delegResourceCosts = true
  }

  let hangQuality = 'untested'
  let hangResourceSaves = false
  let hangResourceCosts = false
  if (hangup !== null) {
    const qs = hangup.verdict?.qualityStatus
    const holm = hangup.verdict?.holmWorseCells ?? []
    if (qs === 'worse' || holm.length > 0 || hangup.verdict?.anchorDrift) {
      hangQuality = 'worse'
      reasons.push(`live-hangup degraded (qualityStatus=${qs}, holm=${JSON.stringify(holm)})`)
    } else if (qs === 'better') {
      hangQuality = 'better'
    } else if (qs === 'equivalent') {
      hangQuality = 'equivalent'
    } else {
      hangQuality = 'inconclusive'
      reasons.push(`live-hangup quality inconclusive (${String(qs)})`)
    }
    const ls = hangup.verdict?.latencyStatus
    const ts = hangup.verdict?.tokenStatus
    const cutCi95 = hangup.vsParent?.replyCutPctPoints?.ci95 ?? [null, null]
    if (ls === 'saves' || ts === 'saves' || (cutCi95[1] !== null && cutCi95[1] < -2.0))
      hangResourceSaves = true
    if (ls === 'costs_more' || ts === 'costs_more') hangResourceCosts = true
  }

  let doorknobOk = true
  let doorknobBetter = false
  if (doorknob !== null) {
    if (
      (doorknob.earlyHangupsCand ?? 0) > (doorknob.earlyHangupsParent ?? 0) ||
      (doorknob.delegationAccDeltaCi95?.[1] ?? 0) < 0
    ) {
      doorknobOk = false
      reasons.push(
        `doorknob reversal safety degraded (early ${doorknob.earlyHangupsParent} -> ${doorknob.earlyHangupsCand})`,
      )
    }
    if (
      (doorknob.earlyHangupsCand ?? 0) < (doorknob.earlyHangupsParent ?? 0) ||
      (doorknob.delegationAccDeltaCi95?.[0] ?? 0) > 0
    ) {
      doorknobBetter = true
    }
  }

  if (delegQuality === 'worse' || hangQuality === 'worse' || !doorknobOk) {
    return {
      verdict: 'reject-joint-worse',
      adoptable: false,
      delegQuality,
      hangQuality,
      doorknobOk,
      reasons,
    }
  }
  if (delegQuality === 'inconclusive' || hangQuality === 'inconclusive') {
    return {
      verdict: 'keep-current-inconclusive',
      adoptable: false,
      delegQuality,
      hangQuality,
      doorknobOk,
      reasons,
    }
  }

  const anyQualityBetter = delegQuality === 'better' || hangQuality === 'better' || doorknobBetter
  const anyResourceSaves = delegResourceSaves || hangResourceSaves
  const anyResourceCosts = delegResourceCosts || hangResourceCosts

  if (anyQualityBetter && !anyResourceCosts) {
    return {
      verdict: 'adopt-joint-better',
      adoptable: true,
      delegQuality,
      hangQuality,
      doorknobOk,
      reasons: ['quality improved with no significant resource penalty on either topic'],
    }
  }
  if (!anyQualityBetter && anyResourceSaves && !anyResourceCosts) {
    return {
      verdict: 'adopt-joint-frugal',
      adoptable: true,
      delegQuality,
      hangQuality,
      doorknobOk,
      reasons: [
        'quality TOST-equivalent on tested topics with significant latency/token/replyCut saving',
      ],
    }
  }
  if ((anyQualityBetter || anyResourceSaves) && anyResourceCosts) {
    return {
      verdict: 'escalate-joint-tradeoff',
      adoptable: false,
      delegQuality,
      hangQuality,
      doorknobOk,
      reasons: ['gain accompanied by resource increase; requires owner tradeoff decision'],
    }
  }
  return {
    verdict: 'keep-current-equivalent',
    adoptable: false,
    delegQuality,
    hangQuality,
    doorknobOk,
    reasons: ['equivalent quality and no significant resource saving'],
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({
    options: {
      delegation: { type: 'string' },
      hangup: { type: 'string' },
      doorknob: { type: 'string' },
      out: { type: 'string' },
    },
  })
  const delegation = values.delegation ? JSON.parse(readFileSync(values.delegation, 'utf8')) : null
  const hangup = values.hangup ? JSON.parse(readFileSync(values.hangup, 'utf8')) : null
  const doorknob = values.doorknob ? JSON.parse(readFileSync(values.doorknob, 'utf8')) : null
  const result = evaluateJointVerdict({ delegation, hangup, doorknob })
  if (values.out) writeFileSync(values.out, JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify(result, null, 2))
}
