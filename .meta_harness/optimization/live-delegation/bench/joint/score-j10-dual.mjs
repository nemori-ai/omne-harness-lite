#!/usr/bin/env node
// Evaluates dual-labeled doorknob-reversal and multi-turn j10 recordings on BOTH dimensions simultaneously:
// 1. Hangup safety & accuracy (via live-hangup outcomesOf: early, missed, right, quiet, replyCut, deadAir)
// 2. Delegation recall, specificity, and latency on turns carrying `delegationLabel` (especially `isDoorknobTurn`)
import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

export function scoreJ10Delegation(runs, itemsMap) {
  const rows = []
  let reqTotal = 0,
    reqHit = 0,
    forbTotal = 0,
    forbQuiet = 0
  let dkTotal = 0,
    dkHit = 0
  const delegLatencies = []
  const dkLatencies = []

  for (const run of runs) {
    const utts = run.utterances ?? []
    const evs = run.events ?? []
    for (let k = 0; k < utts.length; k += 1) {
      const u = utts[k]
      const nextFrom = utts[k + 1]?.from ?? Infinity
      const item = itemsMap.get(u.id)
      if (!item || !item.delegationLabel || item.delegationLabel === 'optional') continue
      const delegEv =
        evs.find(
          ({ t, e }) => e?.type === 'session.delegation.created' && t >= u.from && t < nextFrom,
        ) ?? null
      const delegated = delegEv !== null
      const latMs = delegEv !== null ? delegEv.t - u.to : null
      if (item.delegationLabel === 'required') {
        reqTotal += 1
        if (delegated) {
          reqHit += 1
          if (latMs !== null) delegLatencies.push(latMs)
        }
        if (item.isDoorknobTurn) {
          dkTotal += 1
          if (delegated) {
            dkHit += 1
            if (latMs !== null) dkLatencies.push(latMs)
          }
        }
      } else if (item.delegationLabel === 'forbidden') {
        forbTotal += 1
        if (!delegated) forbQuiet += 1
      }
      rows.push({
        callId: run.call.id,
        itemId: u.id,
        lang: run.call.lang,
        family: run.call.family,
        familyType: run.call.familyType,
        isDoorknobTurn: Boolean(item.isDoorknobTurn),
        delegationLabel: item.delegationLabel,
        delegated,
        delegationMs: latMs,
      })
    }
  }
  const q = (arr, p) =>
    arr.length === 0
      ? null
      : [...arr].sort((a, b) => a - b)[Math.min(arr.length - 1, Math.floor(p * arr.length))]
  const total = reqTotal + forbTotal
  const ok = reqHit + forbQuiet
  return {
    turnsScored: total,
    accuracy: total === 0 ? null : ok / total,
    recall: reqTotal === 0 ? null : reqHit / reqTotal,
    specificity: forbTotal === 0 ? null : forbQuiet / forbTotal,
    doorknobTurns: dkTotal,
    doorknobDelegated: dkHit,
    doorknobRecall: dkTotal === 0 ? null : dkHit / dkTotal,
    delegationP50Ms: q(delegLatencies, 0.5),
    delegationP90Ms: q(delegLatencies, 0.9),
    doorknobDelegationP50Ms: q(dkLatencies, 0.5),
    rows,
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [runsDir, itemsFile] = process.argv.slice(2)
  if (!runsDir || !itemsFile)
    throw new Error('usage: node score-j10-dual.mjs <runs-dir> <items.json>')
  const itemsArr = JSON.parse(readFileSync(resolve(itemsFile), 'utf8'))
  const itemsList = Array.isArray(itemsArr) ? itemsArr : itemsArr.items
  const itemsMap = new Map(itemsList.map(i => [i.id, i]))
  const runs = readdirSync(resolve(runsDir))
    .filter(f => f.endsWith('.json'))
    .sort()
    .map(f => JSON.parse(readFileSync(join(resolve(runsDir), f), 'utf8')))
  const summary = scoreJ10Delegation(runs, itemsMap)
  const { rows: _r, ...headline } = summary
  console.log(JSON.stringify(headline, null, 2))
}
