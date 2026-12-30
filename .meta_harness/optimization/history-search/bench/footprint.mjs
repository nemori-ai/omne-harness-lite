// What finding by meaning takes of the machine: time, memory and disk, over an index `product.mjs` made.
//
//   node footprint.mjs <index dir> <model dir>
//
// It gives up the vectors that lie there, takes all in at the pace of the release, asks, and waits until it lets go.
import { execFileSync } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { join, resolve } from 'node:path'

const root = new URL('../../../../', import.meta.url)
const load = path => import(new URL(path, root).href)
const { createSqliteHistoryMeaning, removeHistoryMeaning } = await load(
  'packages/session/session-search-sqlite/dist/index.js',
)
const { testingTenant } = await load('packages/session/session-contract/dist/testing.js')
const { LOCAL_HISTORY_MEANING } = await load(
  'apps/harness-server/dist/local/history-meaning-defaults.js',
)

const [directory, modelDirectory] = process.argv.slice(2).map(path => resolve(path))
const forMs = Number(process.argv[4] ?? 40_000)
const TENANT = testingTenant('org_h1st0rysearch0000000000000', 'acc_h1st0rysearch0000000000000')
const { pieces, model, pace, answerWithinMs } = LOCAL_HISTORY_MEANING
const alive = setInterval(() => {}, 1000)
const wait = ms => new Promise(resolve_ => setTimeout(resolve_, ms))
const mb = bytes => Math.round(bytes / 1e6)
// What the system counts against the process, where it says so: what was freed but not yet taken back is not in it.
const memory = () => {
  if (process.platform !== 'darwin') return mb(process.memoryUsage().rss)
  const told = /phys_footprint:\s+([\d.]+) ([KMG])B/u.exec(
    execFileSync('/usr/bin/footprint', [String(process.pid)], { encoding: 'utf8' }),
  )
  return Math.round(Number(told[1]) * { K: 1 / 1024, M: 1, G: 1024 }[told[2]])
}
const size = pattern =>
  readdirSync(directory, { recursive: true })
    .filter(name => pattern.test(name))
    .reduce((sum, name) => sum + statSync(join(directory, name)).size, 0)
const spec = {
  scope: { kind: 'tenant' },
  archived: 'all',
  workspace: null,
  segment: null,
  authorRoles: [],
  from: null,
  to: null,
  kinds: ['message.user', 'message.assistant'],
  parts: ['words'],
  modelReadable: 'any',
}
removeHistoryMeaning(directory, TENANT)
global.gc?.()
const before = memory()
const meaning = createSqliteHistoryMeaning({
  root: directory,
  model: { directory: modelDirectory, name: model.name },
  pieces,
  pace,
  answerWithinMs,
  idleMs: 2000,
})
const delay = monitorEventLoopDelay({ resolution: 5 })
delay.enable()
const cpu = process.cpuUsage()
const began = performance.now()
let peak = 0
const watch = setInterval(() => (peak = Math.max(peak, memory())), 1500)
const through = await Promise.race([
  meaning.follow(TENANT).then(() => true),
  wait(forMs).then(() => false),
])
const took = performance.now() - began
const { user, system } = process.cpuUsage(cpu)
delay.disable()
const share = (user + system) / 1000 / took
console.log(
  `takes in: ${through ? 'all' : 'part'} in ${(took / 1000).toFixed(1)} s, ${(share * 100).toFixed(0)}% of a core; memory ${before} -> peak ${peak} MB; main thread held p99 ${(delay.percentile(99) / 1e6).toFixed(1)} ms, most ${(delay.max / 1e6).toFixed(1)} ms`,
)
console.log(
  `on disk: vectors ${mb(size(/n\d+\.db/u))} MB beside an index of ${mb(size(/g\d+\.db$/u))} MB`,
)
const generation = Number(
  /g(\d+)\.db/u.exec(
    readdirSync(directory, { recursive: true }).find(name => /g\d+\.db$/u.test(name)),
  )[1],
)
const times = []
for (let at = 0; at < 40; at += 1) {
  const start = performance.now()
  const found = await meaning.nearest({
    tenant: TENANT,
    generation,
    texts: ['how we fixed the login that kept failing', `the ${at} recipe with chicken`],
    spec,
    sessions: null,
    window: { from: null, to: null },
    limit: 100,
  })
  times.push('failure' in found ? NaN : performance.now() - start)
}
const sorted = times.toSorted((a, b) => a - b)
console.log(
  `asked: ${times.filter(Number.isNaN).length} of 40 not answered; first ${times[0].toFixed(0)} ms, half ${sorted[20]?.toFixed(0)} ms, p95 ${sorted[37]?.toFixed(0)} ms; memory ${memory()} MB`,
)
await wait(6000)
console.log(`let go: memory ${memory()} MB`)
clearInterval(watch)
clearInterval(alive)
await meaning.close()
