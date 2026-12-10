// Renders the numbers of the #2163 rounds into rounds/2163.md, between the two table markers, from the results that
// line left (rounds/2163/summary.json, outcomes.json.gz). No number in that table is typed by hand.
// usage: node bench/ledger-2163.mjs [--check]   (--check exits 1 when the file differs from what this renders)
import { readFileSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { paired } from './joint.mjs'

const here = path => new URL(`../rounds/${path}`, import.meta.url)
const S = JSON.parse(readFileSync(here('2163/summary.json'), 'utf8'))
const PD = JSON.parse(gunzipSync(readFileSync(here('2163/outcomes.json.gz'))).toString('utf8'))
const pct = x => (x === null ? '—' : `${(100 * x).toFixed(1)}%`)
const sec = ms => (ms === null ? '—' : `${(ms / 1000).toFixed(2)}`)
const ci = (a, b) => {
  const p = paired(a, b)
  return `${p.diff.toFixed(0)}（${p.lo.toFixed(0)} 到 ${p.hi.toFixed(0)}）`
}
const ROWS = [
  ['起点', 'start', '—', null],
  ['第一轮', 'r1', '采用', null],
  ['第二轮', 'r2', '采用', null],
  ['第三轮', 'r3', '采用', null],
  ['第四轮', 'r4', '采用', ['start', 'r4']],
  ['第六轮', 'r6', '采用', ['r4', 'r6']],
]
const head =
  '| 轮 | 规则 | 误挂 | 漏挂 | 挂对 | 精确率 | 召回率 | 时延中位数（秒） | 时延 p90（秒） | 代价 | 人的秒之差（95% 区间） | 当时的结论 |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |'
const lines = ROWS.map(([round, key, verdict, pair]) => {
  const r = S.rules[key]
  const t = r.all
  const diff = pair === null ? '没存逐通结局' : ci(PD.outs[pair[0]], PD.outs[pair[1]])
  return `| ${round} | ${r.name} | ${t.early} | ${t.missed} | ${t.right} | ${pct(t.precision)} | ${pct(t.recall)} | ${sec(t.p50)} | ${sec(t.p90)} | ${t.cost} | ${diff} | ${verdict} |`
})
const r7 = S.round7
const r8 = S.round8
const extra = [
  `| 第七轮 | 32 个剧本，旧交代 → 新交代 | ${r7.off.early} → ${r7.on.early} | ${r7.off.missed} → ${r7.on.missed} | ${r7.off.right} → ${r7.on.right} | ${pct(r7.off.precision)} → ${pct(r7.on.precision)} | ${pct(r7.off.recall)} → ${pct(r7.on.recall)} | ${sec(r7.off.p50)} → ${sec(r7.on.p50)} | ${sec(r7.off.p90)} → ${sec(r7.on.p90)} | ${r7.off.cost} → ${r7.on.cost} | ${ci(
    PD.round7.off.map(o => ({ ...o, call: o.call.split(':')[1] })),
    PD.round7.on.map(o => ({ ...o, call: o.call.split(':')[1] })),
  )} | 采用 |`,
  `| 第八轮 | 9 通确认：产品 → 候选 | ${r8.shipped.early} → ${r8.candidate.early} | ${r8.shipped.missed} → ${r8.candidate.missed} | ${r8.shipped.right} → ${r8.candidate.right} | — | ${pct(r8.shipped.recall)} → ${pct(r8.candidate.recall)} | — | — | ${r8.shipped.cost} → ${r8.candidate.cost} | 没算 | 没有通过，迭代停止 |`,
]
const table = [head, ...lines, ...extra].join('\n')
const file = here('2163.md')
const text = readFileSync(file, 'utf8')
const [before, rest] = text.split('<!-- table:start -->')
const after = rest.split('<!-- table:end -->')[1]
const next = `${before}<!-- table:start -->\n${table}\n<!-- table:end -->${after}`
if (process.argv.includes('--check')) {
  if (next !== text) {
    console.log('rounds/2163.md differs from what the results render; run without --check')
    process.exitCode = 1
  } else console.log('rounds/2163.md matches the results')
} else writeFileSync(file, next)
