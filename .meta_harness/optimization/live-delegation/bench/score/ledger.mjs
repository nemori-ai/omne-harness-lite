#!/usr/bin/env node
// Maintains the structured machine-readable hill-climbing & cost ledger (`rounds/climb-ledger.json`) for charting
// and third-party audit. Records quality, d'/c, per-slice breakdowns, paired comparisons (vs parent and vs anchor),
// latency quantiles, prompt character/token footprint, and actual upstream call/second/USD spend for every stage
// and round (including rejected rounds).
// Usage: node ledger.mjs upsert --ledger <climb-ledger.json> --entry <jsonFile>
//        node ledger.mjs record-arm --ledger <climb-ledger.json> --id <roundId> --stage <stage> --round <n>
//             --split <split> --arm <armName> --rec-dir <recDir/armName> --obs <obs.jsonl> --scripts <scripts.jsonl>
//             [--difficulty <difficulty.json>] [--cmp-parent <cmp.json>] [--cmp-anchor <cmp.json>]
//             [--product <checkout>] [--plugin <checkout>] [--hypothesis <str>] [--adopted <true|false>]
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { gunzipSync } from 'node:zlib'
import { loadProduct } from '../lib/product.mjs'
import { ARMS, startFor } from '../run/arms.mjs'
import { readingsOf } from './readings.mjs'

const quantile = (sorted, q) =>
  sorted.length === 0 ? null : sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
const estimateTokens = text => Math.ceil(Buffer.byteLength(text, 'utf8') / 3.8)

function summarizeRecordings(armRecDir, scriptsMap) {
  if (!armRecDir || !existsSync(armRecDir)) return null
  const files = readdirSync(armRecDir)
    .filter(f => f.endsWith('.json.gz'))
    .sort()
  const hash = createHash('sha256')
  let calls = 0,
    errors = 0,
    billedSeconds = 0
  const writeDelays = []
  for (const f of files) {
    const raw = readFileSync(join(armRecDir, f))
    hash.update(raw)
    const rec = JSON.parse(gunzipSync(raw).toString('utf8'))
    calls += 1
    if (rec.error !== null) errors += 1
    billedSeconds += rec.seconds ?? 0
    const script = scriptsMap.get(rec.script)
    if (script) {
      for (const c of rec.client) {
        if (c.kind === 'write') {
          const ev = script.events.find(e => e.id === c.id)
          const rt = rec.turns[c.turn]
          if (ev && rt) writeDelays.push(c.t - (rt.speechEnd + ev.offsetMs))
        }
      }
    }
  }
  writeDelays.sort((a, b) => a - b)
  return {
    callsRecorded: calls,
    callErrors: errors,
    billedSecondsTotal: billedSeconds,
    liveUsdActual: Number(((billedSeconds * 0.05) / 60).toFixed(4)),
    writeAddedDelayP50Ms: quantile(writeDelays, 0.5),
    writeAddedDelayP90Ms: quantile(writeDelays, 0.9),
    recordingsSha256: hash.digest('hex'),
  }
}

function compactReading(r) {
  return {
    turns: r.turns,
    families: r.families,
    accuracy: r.accuracy.p,
    accuracyCi95: r.accuracy.clustered[0] != null ? r.accuracy.clustered : r.accuracy.ci,
    recall: r.recall.p,
    specificity: r.specificity.p,
    dPrime: r.dPrime,
    criterion: r.criterion,
    passAllReps: r.passAllReps.p,
    strandedPer100: r.strandedPer100.value,
    strandedCi95: r.strandedPer100.clustered,
    refusedPer100: r.refusedPer100,
    waitedPer100: r.waitedPer100,
    delegationP50Ms: r.delegationMs.p50,
    delegationP90Ms: r.delegationMs.p90,
    firstOutP50Ms: r.firstOutMs.p50,
    firstOutP90Ms: r.firstOutMs.p90,
    secondsPerTurn: r.cost.secondsPerTurn,
    dollarsPer100Turns: r.cost.dollarsPer100Turns,
  }
}

function compactCompare(cmp) {
  if (!cmp) return null
  return {
    parent: cmp.parent,
    verdict: cmp.verdict,
    sliceGuardHolds: cmp.quality.sliceGuardHolds,
    deltaAccuracy: cmp.overall.accuracy.delta,
    ci90Accuracy: cmp.overall.accuracy.ci90,
    ci95Accuracy: cmp.overall.accuracy.ci95,
    deltaStrandedPer100: cmp.overall.strandedPer100.delta,
    ci90Stranded: cmp.overall.strandedPer100.ci90,
    ci95Stranded: cmp.overall.strandedPer100.ci95,
    deltaDelegationMeanMs: cmp.overall.delegationMsMean.delta,
    deltaDollarsPer100Turns: cmp.overall.dollarsPer100Turns.delta,
  }
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      ledger: { type: 'string' },
      entry: { type: 'string' },
      id: { type: 'string' },
      stage: { type: 'string' },
      round: { type: 'string' },
      split: { type: 'string' },
      arm: { type: 'string' },
      'rec-dir': { type: 'string' },
      obs: { type: 'string' },
      scripts: { type: 'string' },
      difficulty: { type: 'string' },
      'cmp-parent': { type: 'string' },
      'cmp-anchor': { type: 'string' },
      product: { type: 'string' },
      plugin: { type: 'string' },
      hypothesis: { type: 'string' },
      adopted: { type: 'string' },
      notes: { type: 'string' },
    },
  })
  if (!values.ledger) throw new Error('--ledger is required')
  const ledger = existsSync(values.ledger)
    ? JSON.parse(readFileSync(values.ledger, 'utf8'))
    : { schemaVersion: 1, topic: 'live-delegation', entries: [] }

  let record
  if (positionals[0] === 'upsert') {
    record = JSON.parse(readFileSync(values.entry, 'utf8'))
  } else if (positionals[0] === 'record-arm') {
    const scriptsList = readFileSync(values.scripts, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l))
    const scripts = new Map(scriptsList.map(s => [s.id, s]))
    const rows = readFileSync(values.obs, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l))
      .filter(r => r.arm === values.arm && scripts.has(r.script))
    const levels = values.difficulty
      ? (JSON.parse(readFileSync(values.difficulty, 'utf8')).turns ?? {})
      : {}
    const familyOf = id => scripts.get(id).family
    const turnKey = row => row.turnId ?? scripts.get(row.script).turns[row.turn].id
    const cut = fn => {
      const keys = [...new Set(rows.map(fn))].sort()
      return Object.fromEntries(
        keys.map(k => [
          k,
          compactReading(
            readingsOf(
              rows.filter(r => fn(r) === k),
              familyOf,
            ),
          ),
        ]),
      )
    }

    let promptStats = null
    if (values.product && ARMS[values.arm]) {
      const product = await loadProduct(values.product, values.plugin ?? null)
      const arm = ARMS[values.arm]
      const codingStart = await startFor(product, arm, { definition: 'coding', k: 'coding' })
      const screenStart = product.plugin
        ? await startFor(product, arm, { definition: 'coding', k: 'screen' })
        : codingStart
      const codingInstr = codingStart.message.session.instructions
      const screenInstr = screenStart.message.session.instructions
      const defLen = (
        arm.compactSystem
          ? product.definitionSummary('coding')
          : arm.openingSections
            ? product.openingDefinition('coding')
            : product.definition('coding')
      ).length
      promptStats = {
        codingInstructionsChars: codingInstr.length,
        screenInstructionsChars: screenInstr.length,
        frontPlusDisclosureCodingChars: codingInstr.length - defLen - 2,
        frontPlusDisclosureScreenChars: screenInstr.length - defLen - 2,
        estimatedTokensCoding: estimateTokens(codingInstr),
        estimatedTokensScreen: estimateTokens(screenInstr),
      }
    }

    const recStats = summarizeRecordings(values['rec-dir'], scripts)
    const cmpParent = values['cmp-parent']
      ? JSON.parse(readFileSync(values['cmp-parent'], 'utf8'))
      : null
    const cmpAnchor = values['cmp-anchor']
      ? JSON.parse(readFileSync(values['cmp-anchor'], 'utf8'))
      : null

    record = {
      id: values.id,
      recordedAt: new Date().toISOString(),
      stage: values.stage ?? 'climb',
      round: Number(values.round ?? 0),
      split: values.split ?? 'tuning',
      arm: values.arm,
      hypothesis: values.hypothesis ?? null,
      adopted: values.adopted === 'true' ? true : values.adopted === 'false' ? false : null,
      notes: values.notes ?? null,
      promptStats,
      headline: compactReading(readingsOf(rows, familyOf)),
      slices: {
        byLang: cut(r => scripts.get(r.script).lang),
        byWorld: cut(r => scripts.get(r.script).world.k),
        byWrote: cut(r =>
          scripts.get(r.script).events.some(e => e.turn === r.turn) ? 'write' : 'no-write',
        ),
        byRule: cut(r => r.label.rule),
        ...(values.difficulty
          ? { byDifficulty: cut(r => levels[turnKey(r)]?.level ?? 'ungraded') }
          : {}),
      },
      comparisonVsParent: compactCompare(cmpParent),
      comparisonVsAnchor: compactCompare(cmpAnchor),
      costAndLatency: recStats,
    }
  } else {
    throw new Error('usage: ledger.mjs upsert|record-arm ...')
  }

  const idx = ledger.entries.findIndex(e => e.id === record.id)
  if (idx >= 0) ledger.entries[idx] = record
  else ledger.entries.push(record)
  writeFileSync(values.ledger, JSON.stringify(ledger, null, 1) + '\n')
  console.log(`ledger updated: ${record.id} (total entries: ${ledger.entries.length})`)
}

if (import.meta.url === `file://${process.argv[1]}`) await main()
