// How often the search of the product finds a message a question is about, in the history made for that question:
// by the words of the question, with those a small model gives, and by meaning too. It runs the search itself.
// Build the repository first.
//
//   node product.mjs <sessions.jsonl.gz> <items.jsonl> <index dir> <model dir> <out.jsonl>
//
// sessions: { id, title, messages: [{ role, text }] } a line.
// items: { id, sessions, gold: [[session, message]], text, words, said } a line; a message counts from 0.
// index dir: kept between runs; made anew when it is empty.
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gunzipSync } from 'node:zlib'

const root = new URL('../../../../', import.meta.url)
const load = path => import(new URL(path, root).href)
const { compileQuery, queryDigest, searchHistory } = await load('packages/session/session-search/dist/index.js')
const { createMemoryLog, indexThrough } = await load('packages/session/session-search/dist/testing.js')
const { createSqliteHistoryIndex, createSqliteHistoryMeaning } = await load('packages/session/session-search-sqlite/dist/index.js')
const { testingTenant } = await load('packages/session/session-contract/dist/testing.js')
const { LOCAL_HISTORY_SEARCH } = await load('apps/harness-server/dist/local/operator-defaults.js')
const { LOCAL_HISTORY_MEANING } = await load('apps/harness-server/dist/local/history-meaning-defaults.js')

const [sessionsFile, itemsFile, directory, modelDirectory, out] = process.argv.slice(2).map(path => resolve(path))
const lines = text => text.split('\n').filter(Boolean).map(line => JSON.parse(line))
const TENANT = testingTenant('org_h1st0rysearch0000000000000', 'acc_h1st0rysearch0000000000000')
const KINDS = { user: 'message.user', assistant: 'message.assistant' }
const log = createMemoryLog()
const places = new Map()
let messages = 0
for (const { id, title, messages: said } of lines(gunzipSync(readFileSync(sessionsFile)).toString('utf8'))) {
  for (const [at, { role, text }] of said.entries()) {
    if (text.trim() === '') continue
    messages += 1
    places.set(`${id}/${at}`, log.commit(id, [{ kind: KINDS[role] ?? 'message.tool', blocks: [{ type: 'text', text }] }], messages))
  }
  log.title(id, title)
}
mkdirSync(directory, { recursive: true })
const alive = setInterval(() => {}, 1000)
const index = createSqliteHistoryIndex({ root: directory })
const { pieces, model } = LOCAL_HISTORY_MEANING
const meaning = createSqliteHistoryMeaning({
  root: directory,
  model: { directory: modelDirectory, name: model.name },
  pieces,
  pace: { stretchMs: 1000, restTimes: 0 },
  answerWithinMs: 60_000,
  idleMs: 600_000,
})
const deps = { index, log: log.reader, now: () => 0 }
const sizeOf = pattern =>
  readdirSync(directory, { recursive: true })
    .filter(name => pattern.test(name))
    .reduce((sum, name) => sum + statSync(join(directory, name)).size, 0) / 1e6
try {
  if ((await index.state(TENANT)).kind === 'absent') {
    const { generation } = (await index.beginRebuild(TENANT, log.sessions().length)).ok
    for (const session of log.sessions())
      await indexThrough(deps, { tenant: TENANT, generation, session }, log.tail(session))
    await index.adopt(TENANT, generation)
  }
  const began = performance.now()
  await meaning.follow(TENANT)
  console.log(`${messages} messages, ${log.sessions().length} sessions; index ${sizeOf(/(^|\/)\d*g?\d+\.db/u).toFixed(1)} MB, all files ${sizeOf(/\.db/u).toFixed(1)} MB, vectors ${sizeOf(/n\d+\.db/u).toFixed(2)} MB, taken in in ${((performance.now() - began) / 1000).toFixed(1)} s`)
  const { query, search } = LOCAL_HISTORY_SEARCH.policy
  const limits = { ...query, maxScopeSessions: 1e6 }
  const placed = async (item, more, by) => {
    const spec = {
      scope: { kind: 'sessions', sessions: item.sessions },
      archived: 'all', workspace: null, from: null, to: null, kinds: [], parts: [], modelReadable: 'any',
      content: { kind: 'closest', text: item.text, ...more },
    }
    const compiled = compileQuery(spec, limits)
    if (typeof compiled === 'string') throw new Error(`${item.id}: ${compiled}`)
    const asked = { tenant: TENANT, query: compiled, digest: queryDigest(spec), cursor: null, pageSize: 50, limits: search }
    const start = performance.now()
    const page = await searchHistory({ ...deps, ...(by ? { meaning } : {}) }, asked)
    const ms = performance.now() - start
    if ('failure' in page || page.ok.unanswered) throw new Error(`${item.id}: no answer`)
    const right = new Set(item.gold.map(([session, at]) => `${session} ${places.get(`${session}/${at}`)}`))
    const at = page.ok.hits.findIndex(hit => right.has(`${hit.session} ${hit.position}`))
    return { rank: at < 0 ? null : at + 1, ms: Math.round(ms) }
  }
  const done = new Set(existsSync(out) ? lines(readFileSync(out, 'utf8')).map(({ id }) => id) : [])
  if (done.size === 0) writeFileSync(out, '')
  for (const item of lines(readFileSync(itemsFile, 'utf8'))) {
    if (done.has(item.id)) continue
    const elsewhere = item.words.length > 0 ? { elsewhere: item.words.join(' ') } : {}
    const said = item.said.length > 0 ? { said: item.said } : {}
    const own = await placed(item, {}, false)
    const floor = await placed(item, elsewhere, false)
    const both = process.env.NO_MEANING ? null : await placed(item, { ...elsewhere, ...said }, true)
    appendFileSync(out, `${JSON.stringify({ id: item.id, own, floor, both })}\n`)
  }
} finally {
  await meaning.close()
  await index.close()
  clearInterval(alive)
}
