// The report of the comparison (C504): the same tasks walked with and without a DRB, read from the kept walks.
// usage: node compare-report.mjs <round dir> [task...]   (walks are <task>-drb-<n> and <task>-plain-<n>)
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { trajectory } from './tune-trajectory.mjs'

const [dir, ...picked] = process.argv.slice(2)
const tasks = picked.length === 0 ? ['edit', 'reply', 'watch'] : picked
const LABEL = { drb: '有 DRB', plain: '没有 DRB' }

function walksOf(task, condition) {
  const prefix = `${task}-${condition}-`
  return readdirSync(dir)
    .filter(name => name.startsWith(prefix) && existsSync(join(dir, name, 'trajectory.json')))
    .toSorted()
    .map(name => {
      const kept = JSON.parse(readFileSync(join(dir, name, 'trajectory.json'), 'utf8'))
      const history = join(dir, name, 'history.txt')
      const calls = existsSync(history) ? trajectory(readFileSync(history, 'utf8')) : kept.calls
      return { ...kept, calls }
    })
}
const sum = (list, pick) => list.reduce((total, each) => total + pick(each), 0)
const mean = (list, pick) => (list.length === 0 ? 0 : Math.round(sum(list, pick) / list.length))

function rowOf(task, condition) {
  const walks = walksOf(task, condition)
  return {
    task,
    condition,
    walks: walks.length,
    reached: walks.filter(each => each.ok).length,
    atOnce: walks.filter(each => each.ok && each.facts?.clarifications === 0).length,
    clarifications: sum(walks, each => each.facts?.clarifications ?? 0),
    misoperations: sum(walks, each => (each.facts?.misoperations ?? []).length),
    retries: sum(walks, each => each.calls.filter(call => call.class === 'error').length),
    calls: mean(walks, each => each.calls.length),
    seconds: mean(walks, each => each.seconds ?? 0),
    tokens: mean(walks, each => each.tokens ?? 0),
    cost: sum(walks, each => each.cost ?? 0),
    what: walks.flatMap(each => each.facts?.misoperations ?? []),
  }
}

const rows = tasks.flatMap(task => [rowOf(task, 'drb'), rowOf(task, 'plain')])
const total = condition => {
  const mine = rows.filter(row => row.condition === condition)
  return {
    task: '合计',
    condition,
    walks: sum(mine, row => row.walks),
    reached: sum(mine, row => row.reached),
    atOnce: sum(mine, row => row.atOnce),
    clarifications: sum(mine, row => row.clarifications),
    misoperations: sum(mine, row => row.misoperations),
    retries: sum(mine, row => row.retries),
    calls: mean(mine, row => row.calls),
    seconds: mean(mine, row => row.seconds),
    tokens: mean(mine, row => row.tokens),
    cost: sum(mine, row => row.cost),
    what: [],
  }
}
const all = [...rows, total('drb'), total('plain')]
const line = row =>
  `| ${row.task} | ${LABEL[row.condition]} | ${String(row.reached)}/${String(row.walks)} | ${String(row.atOnce)}/${String(row.walks)} | ${String(row.clarifications)} | ${String(row.misoperations)} | ${String(row.retries)} | ${String(row.calls)} | ${String(row.seconds)} | ${String(row.tokens)} | ${row.cost.toFixed(2)} |`
const lines = [
  '| 任务 | 条件 | 做成 | 一句话做成 | 补充说明的次数 | 误操作 | 被拒后重试 | 每遍调用 | 每遍秒数 | 每遍 token | 花费 |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...all.map(line),
  '',
  ...rows
    .filter(row => row.what.length > 0)
    .map(row => `- ${row.task}（${LABEL[row.condition]}）的误操作：${row.what.join('；')}`),
]
writeFileSync(join(dir, 'report.json'), JSON.stringify({ rows: all }, null, 2))
writeFileSync(join(dir, 'report.md'), `${lines.join('\n')}\n`)
console.log(lines.join('\n'))
