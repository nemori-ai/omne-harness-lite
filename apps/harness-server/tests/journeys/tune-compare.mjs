// Judges one tuning round against the one before (C505): no journey reaches its goal in fewer walks; the calls and
// the tokens of the whole set, counted over the walks that reached the goal, are not more; each detour named to be removed shows in at most one walk of three.
// usage: node tune-compare.mjs <before table.json> <after table.json> [detour key...]
import { readFileSync } from 'node:fs'

const [beforeFile, afterFile, ...named] = process.argv.slice(2)
const before = JSON.parse(readFileSync(beforeFile, 'utf8'))
const after = JSON.parse(readFileSync(afterFile, 'utf8'))
const lines = [`第 ${before.round} 轮（${before.head}）→ 第 ${after.round} 轮（${after.head}）`, '']
let held = true
const judge = (ok, text) => {
  if (!ok) held = false
  lines.push(`- ${ok ? '成立' : '不成立'}：${text}`)
}
for (const row of after.rows) {
  const was = before.rows.find(each => each.journey === row.journey)
  if (was === undefined) continue
  judge(
    row.reached >= was.reached,
    `${row.journey} 做成 ${String(was.reached)}/${String(was.walks)} → ${String(row.reached)}/${String(row.walks)}`,
  )
}
judge(
  after.total.done.calls <= before.total.done.calls,
  `按做成的遍折算，全组调用 ${String(before.total.done.calls)} → ${String(after.total.done.calls)}`,
)
judge(
  after.total.done.tokens <= before.total.done.tokens,
  `按做成的遍折算，全组 token ${String(before.total.done.tokens)} → ${String(after.total.done.tokens)}`,
)
lines.push(
  `- 原始合计（没做成的遍也算在内，只列不判）：调用 ${String(before.total.calls)} → ${String(after.total.calls)}（任务 ${String(before.total.task)} → ${String(after.total.task)}，披露 ${String(before.total.disclosure)} → ${String(after.total.disclosure)}，出错 ${String(before.total.error)} → ${String(after.total.error)}），token ${String(before.total.tokens)} → ${String(after.total.tokens)}`,
)
for (const key of named) {
  const [journey, ...rest] = key.split(' / ')
  const detour = rest.join(' / ')
  const now = after.rows
    .find(row => row.journey === journey)
    ?.detours.find(each => each.key === detour)
  const was = before.rows
    .find(row => row.journey === journey)
    ?.detours.find(each => each.key === detour)
  judge(
    (now?.walks ?? 0) <= 1,
    `点名的弯路「${journey}：${detour}」${String(was?.walks ?? 0)} 遍 → ${String(now?.walks ?? 0)} 遍`,
  )
}
lines.push('', held ? '这一轮的判据都成立。' : '这一轮有判据不成立。')
console.log(lines.join('\n'))
process.exit(held ? 0 : 1)
