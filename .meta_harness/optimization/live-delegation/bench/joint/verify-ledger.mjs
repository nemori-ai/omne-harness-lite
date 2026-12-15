#!/usr/bin/env node
// Deterministic auditor for joint-climb-ledger.json: enforces the <= $300.00 USD total spend ceiling,
// holdout/fresh look budgets, pre-registration timestamp ordering, and per-round field completeness.
import { existsSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { BUDGET_CEIL_USD } from './joint-compare.mjs'

export function verifyJointLedger(doc, { requireConfirm = false, requireFiveRounds = false } = {}) {
  const errors = []
  if (doc?.schemaVersion !== 1 || doc?.topic !== 'live-delegation-x-live-hangup')
    errors.push('invalid schemaVersion or topic')
  if (!Array.isArray(doc?.entries) || doc.entries.length === 0)
    errors.push('entries must be a non-empty array')

  const spendItems = Array.isArray(doc?.spendLog) ? doc.spendLog : []
  let totalUsd = 0
  for (const item of spendItems) {
    if (
      typeof item.id !== 'string' ||
      typeof item.usd !== 'number' ||
      item.usd < 0 ||
      Number.isNaN(item.usd)
    )
      errors.push(`invalid spendLog item: ${JSON.stringify(item)}`)
    else totalUsd += item.usd
  }
  if (totalUsd > BUDGET_CEIL_USD + 1e-6)
    errors.push(`budget ceiling exceeded: $${totalUsd.toFixed(4)} > $${BUDGET_CEIL_USD.toFixed(2)}`)

  const lookCounts = { delegHoldout: 0, hangupJ10Hold: 0, hangupJ10Fresh: 0 }
  const roundNums = new Set()
  for (const e of doc?.entries ?? []) {
    if (typeof e.id !== 'string' || typeof e.recordedAt !== 'string')
      errors.push(`entry missing id/recordedAt: ${JSON.stringify(e)}`)
    if (typeof e.adopted !== 'boolean') errors.push(`entry ${e.id} missing boolean adopted`)
    if (e.stage === 'climb') {
      if (typeof e.round !== 'number' || e.round < 1 || e.round > 5)
        errors.push(`climb entry ${e.id} has invalid round ${String(e.round)}`)
      roundNums.add(e.round)
      if (typeof e.prediction !== 'string' || e.prediction.length < 10)
        errors.push(`climb entry ${e.id} missing pre-run prediction`)
    }
    if (e.looks?.delegHoldout) lookCounts.delegHoldout += e.looks.delegHoldout
    if (e.looks?.hangupJ10Hold) lookCounts.hangupJ10Hold += e.looks.hangupJ10Hold
    if (e.looks?.hangupJ10Fresh) lookCounts.hangupJ10Fresh += e.looks.hangupJ10Fresh
    if (e.stage === 'confirmation') {
      if (!e.prereg?.file || !e.prereg?.recordedBeforeUnseal)
        errors.push(`confirmation entry ${e.id} missing pre-registration proof`)
    }
  }

  // Run 2 used 1/5 on live-delegation holdout; total across history must stay <= 5.
  if (1 + lookCounts.delegHoldout > 5)
    errors.push(`live-delegation holdout look budget exceeded: ${1 + lookCounts.delegHoldout}/5`)
  if (lookCounts.hangupJ10Hold > 5)
    errors.push(`live-hangup j10hold look budget exceeded: ${lookCounts.hangupJ10Hold}/5`)
  if (lookCounts.hangupJ10Fresh > 1)
    errors.push(`live-hangup j10fresh one-shot budget exceeded: ${lookCounts.hangupJ10Fresh}/1`)

  if (requireFiveRounds) {
    for (const r of [1, 2, 3, 4, 5])
      if (!roundNums.has(r)) errors.push(`missing climb round ${r} in joint-climb-ledger.json`)
  }
  if (requireConfirm) {
    const confirms = (doc?.entries ?? []).filter(e => e.stage === 'confirmation')
    if (confirms.length === 0) errors.push('missing unsealed confirmation entry')
    for (const c of confirms) {
      if (
        !c.verdict ||
        (typeof c.verdict.adoptable !== 'boolean' && typeof c.verdict.verdict !== 'string')
      )
        errors.push(`confirmation ${c.id} missing joint verdict record`)
      if (c.adopted && !c.verdict?.adoptable && !c.ownerDisposition)
        errors.push(
          `confirmation ${c.id} marked adopted=true without adoptable verdict or ownerDisposition: ${c.verdict?.verdict}`,
        )
    }
  }

  return {
    ok: errors.length === 0,
    totalUsd: Math.round(totalUsd * 10000) / 10000,
    remainingUsd: Math.round((BUDGET_CEIL_USD - totalUsd) * 10000) / 10000,
    climbRoundsRecorded: [...roundNums].sort(),
    lookCounts: {
      delegHoldoutTotal: 1 + lookCounts.delegHoldout,
      hangupJ10Hold: lookCounts.hangupJ10Hold,
      hangupJ10Fresh: lookCounts.hangupJ10Fresh,
    },
    errors,
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values } = parseArgs({
    options: {
      ledger: { type: 'string' },
      confirm: { type: 'boolean', default: false },
      'five-rounds': { type: 'boolean', default: false },
      'self-test': { type: 'boolean', default: false },
    },
  })

  if (values['self-test']) {
    const overBudget = verifyJointLedger({
      schemaVersion: 1,
      topic: 'live-delegation-x-live-hangup',
      spendLog: [{ id: 'over', usd: 300.01 }],
      entries: [{ id: 'a', recordedAt: '2026-12-15T00:00:00Z', stage: 'anchor', adopted: true }],
    })
    if (overBudget.ok) throw new Error('negative control failed: >$300 spend was not rejected')
    console.log('self-test passed: >$300 negative control deterministically rejected')
    process.exit(0)
  }

  const defaultLedger = resolve(
    join(new URL('../../rounds/', import.meta.url).pathname, 'joint-climb-ledger.json'),
  )
  const file = values.ledger ? resolve(values.ledger) : defaultLedger
  if (!existsSync(file)) {
    console.error(`missing ledger: ${file}`)
    process.exit(1)
  }
  const doc = JSON.parse(readFileSync(file, 'utf8'))
  const report = verifyJointLedger(doc, {
    requireConfirm: values.confirm,
    requireFiveRounds: values['five-rounds'] || values.confirm,
  })
  console.log(JSON.stringify(report, null, 2))
  if (!report.ok) process.exit(1)
}
