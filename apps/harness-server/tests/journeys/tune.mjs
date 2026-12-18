// One round of the tuning journeys (C505): every journey walked `runs` times, each walk its own deployment, a few
// at a time. It writes <base>/<round>/table.json and table.md: per journey the walks that reached the goal, the
// calls by class, the tokens, and every `<tool> <command>` that was a disclosure or an error with how often.
// usage: L_TREE=<tree> node tune.mjs <base dir> <round> [--set lv] [--runs 3] [--at-once 6] [--reread] [journey...]
// --reread walks nothing: it writes the table again from the kept walks. --set lv walks the live line's set (C501).
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { trajectory } from './tune-trajectory.mjs'

const SETS = {
  default: {
    all: ['gather', 'keep', 'follow', 'connect', 'daily', 'delegate', 'board'],
    runner: 'tune-run.mjs',
    minutes: 25,
  },
  // C20 of #2381: a long report, a small program and an edit across two files.
  files: { all: ['long', 'code', 'edit'], runner: 'tune-run.mjs', minutes: 40 },
  lv: {
    all: ['model', 'effort', 'fork', 'media', 'unfit', 'back', 'two'],
    runner: 'lv-tune-run.mjs',
    minutes: 15,
    background: true,
  },
}
const args = process.argv.slice(2)
const setAt = args.indexOf('--set')
const set = SETS[setAt < 0 ? 'default' : args.splice(setAt, 2)[1]]
const ALL = set.all
const flag = (name, fallback) => {
  const at = args.indexOf(name)
  return at < 0 ? fallback : Number(args.splice(at, 2)[1])
}
const reread = args.includes('--reread')
if (reread) args.splice(args.indexOf('--reread'), 1)
const runs = flag('--runs', 3)
const atOnce = flag('--at-once', 6)
const [base, round, ...picked] = args
const journeys = picked.length === 0 ? ALL : picked
const out = join(base, round)
mkdirSync(out, { recursive: true })
const install = join(base, `${round}-install`)
const env = { ...process.env, L_INSTALL: install }

const walks = journeys.flatMap(journey =>
  Array.from({ length: runs }, (_, index) => ({
    journey,
    dir: join(out, `${journey}-${String(index + 1)}`),
  })),
)
// The first walk deploys the shared install alone; the others then find it there.
const walk = ({ journey, dir }) =>
  new Promise(done => {
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    const child = spawn(process.execPath, [join(import.meta.dirname, set.runner), dir, journey], {
      env,
      stdio: ['ignore', 'ignore', 'ignore'],
    })
    let late = false
    const timer = setTimeout(() => {
      late = true
      child.kill('SIGTERM')
    }, set.minutes * 60_000)
    child.on('exit', () => {
      clearTimeout(timer)
      // A walk stopped before its end leaves its server up: stop it by its own pid.
      const kept = join(dir, 'serve.pid')
      const pid = late && existsSync(kept) ? Number(readFileSync(kept, 'utf8')) : 0
      if (pid > 1)
        try {
          process.kill(pid, 'SIGTERM')
        } catch {}
      done()
    })
  })
const [first, ...rest] = walks
if (!reread && !existsSync(join(install, 'server'))) await walk(first)
const queue = reread ? [] : existsSync(join(first.dir, 'trajectory.json')) ? rest : walks
let next = 0
await Promise.all(
  Array.from({ length: atOnce }, async () => {
    while (next < queue.length) await walk(queue[next++])
  }),
)

const read = ({ journey, dir }) => {
  const file = join(dir, 'trajectory.json')
  if (!existsSync(file))
    return {
      journey,
      ok: false,
      failed: 'no trajectory',
      calls: [],
      counts: { all: 0, task: 0, disclosure: 0, error: 0 },
      tokens: 0,
    }
  const kept = JSON.parse(readFileSync(file, 'utf8'))
  const history = join(dir, 'history.txt')
  if (!existsSync(history)) return kept
  // The classes are read again from the kept history, so that two rounds are sorted by the same rule; follow is
  // judged from its facts in every round (the first round's check words were also the person's own).
  const calls = trajectory(readFileSync(history, 'utf8'), { background: set.background === true })
  const count = kind => calls.filter(call => call.class === kind).length
  const counts = {
    all: calls.length,
    task: count('task'),
    disclosure: count('disclosure'),
    error: count('error'),
  }
  const facts = kept.facts
  const ok =
    journey === 'follow' && facts !== undefined
      ? facts.drb !== null && facts.heard === true && facts.otherThread === false
      : kept.ok
  return { ...kept, ok, calls, counts }
}
const results = walks.map(read)
const sum = (list, pick) => list.reduce((total, each) => total + pick(each), 0)
/** What the walks that reached the goal used, scaled to all the walks: a walk that gave up is no cheaper way. */
function doneOf(mine) {
  const reached = mine.filter(each => each.ok)
  const scaled = pick =>
    reached.length === 0 ? 0 : Math.round((sum(reached, pick) / reached.length) * mine.length)
  return { calls: scaled(each => each.counts.all), tokens: scaled(each => each.tokens) }
}
const rows = journeys.map(journey => {
  const mine = results.filter(each => each.journey === journey)
  const detours = new Map()
  for (const [index, each] of mine.entries())
    for (const call of each.calls.filter(call => call.class !== 'task')) {
      const key = `${call.class}: ${call.tool} ${call.command}${call.target === '' ? '' : ` ${call.target}`}`
      const seen = detours.get(key) ?? { walks: new Set(), count: 0, heads: [] }
      seen.walks.add(index)
      seen.count += 1
      if (call.class === 'error' && seen.heads.length < 2) seen.heads.push(call.head)
      detours.set(key, seen)
    }
  return {
    journey,
    reached: mine.filter(each => each.ok).length,
    walks: mine.length,
    calls: sum(mine, each => each.counts.all),
    task: sum(mine, each => each.counts.task),
    disclosure: sum(mine, each => each.counts.disclosure),
    error: sum(mine, each => each.counts.error),
    tokens: sum(mine, each => each.tokens),
    done: doneOf(mine),
    cost: sum(mine, each => each.cost ?? 0),
    facts: mine.map(each => each.facts ?? each.failed ?? null),
    detours: [...detours].map(([key, seen]) => ({
      key,
      walks: seen.walks.size,
      count: seen.count,
      heads: seen.heads,
    })),
  }
})
const total = {
  reached: sum(rows, row => row.reached),
  walks: sum(rows, row => row.walks),
  calls: sum(rows, row => row.calls),
  task: sum(rows, row => row.task),
  disclosure: sum(rows, row => row.disclosure),
  error: sum(rows, row => row.error),
  tokens: sum(rows, row => row.tokens),
  done: { calls: sum(rows, row => row.done.calls), tokens: sum(rows, row => row.done.tokens) },
  cost: sum(rows, row => row.cost),
}
const head = spawnSync('git', ['-C', process.env.L_TREE, 'rev-parse', '--short', 'HEAD'], {
  encoding: 'utf8',
}).stdout.trim()
writeFileSync(join(out, 'table.json'), JSON.stringify({ round, head, runs, rows, total }, null, 2))
const lines = [
  `# 第 ${round} 轮（头 ${head}，每条 ${String(runs)} 遍）`,
  '',
  '| 旅程 | 做成 | 调用 | 任务 | 披露 | 出错 | token |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...rows.map(
    row =>
      `| ${row.journey} | ${String(row.reached)}/${String(row.walks)} | ${String(row.calls)} | ${String(row.task)} | ${String(row.disclosure)} | ${String(row.error)} | ${String(row.tokens)} |`,
  ),
  `| 合计 | ${String(total.reached)}/${String(total.walks)} | ${String(total.calls)} | ${String(total.task)} | ${String(total.disclosure)} | ${String(total.error)} | ${String(total.tokens)} |`,
  '',
  `按做成的遍折算（每条旅程取做成那几遍的平均，乘遍数）：调用 ${String(total.done.calls)}，token ${String(total.done.tokens)}。`,
  '',
  `花费 ${total.cost.toFixed(2)}（openrouter-credit）。`,
  '',
  ...rows.flatMap(row => [
    `## ${row.journey}`,
    '',
    ...row.facts.map((facts, index) => `- 第 ${String(index + 1)} 遍：${JSON.stringify(facts)}`),
    ...row.detours
      .toSorted((a, b) => b.walks - a.walks || b.count - a.count)
      .map(
        each =>
          `- ${each.key}：${String(each.walks)} 遍里出现，共 ${String(each.count)} 次${each.heads.length === 0 ? '' : `；${each.heads.join(' ‖ ')}`}`,
      ),
    '',
  ]),
]
writeFileSync(join(out, 'table.md'), `${lines.join('\n')}\n`)
console.log(lines.slice(0, 12 + journeys.length).join('\n'))
