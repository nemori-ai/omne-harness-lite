// How often the history search of the product finds the message a question is about, by its own words and with
// the words that stand for them in other languages. It runs the search itself, on an index it builds.
// Build the repository first.
//
//   node look-back-any-language.mjs <corpus dir> <items.jsonl>
//
// corpus dir: conversations as `*.jsonl.gz`, each line { id, messages: [{ role, content }] }.
// items: { group, session, message, text, elsewhere?, among? } a line; `among` names sessions that
// are there besides; `message` counts the messages of that session from 0.
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'

const root = new URL('../../../../', import.meta.url)
const load = path => import(new URL(path, root).href)
const { compileQuery, queryDigest, searchHistory } = await load(
  'packages/session/session-search/dist/index.js',
)
const { createMemoryLog, indexThrough } = await load(
  'packages/session/session-search/dist/testing.js',
)
const { createSqliteHistoryIndex } = await load(
  'packages/session/session-search-sqlite/dist/index.js',
)
const { testingTenant } = await load('packages/session/session-contract/dist/testing.js')
const { LOCAL_HISTORY_SEARCH } = await load('apps/harness-server/dist/local/operator-defaults.js')

const [corpus, itemsFile] = process.argv.slice(2)
const lines = text =>
  text
    .split('\n')
    .filter(line => line.trim() !== '')
    .map(line => JSON.parse(line))
const items = lines(readFileSync(itemsFile, 'utf8'))
const wanted = new Set(items.flatMap(item => [item.session, ...(item.among ?? [])]))
const textOf = content =>
  typeof content === 'string' ? content : (content ?? []).map(block => block.text ?? '').join(' ')

const TENANT = testingTenant('org_h1st0rysearch0000000000000', 'acc_h1st0rysearch0000000000000')
const log = createMemoryLog()
const places = new Map()
let messages = 0
for (const file of readdirSync(corpus)
  .filter(name => name.endsWith('.jsonl.gz'))
  .sort())
  for (const session of lines(gunzipSync(readFileSync(join(corpus, file))).toString('utf8'))) {
    if (!wanted.has(session.id) || session.messages === undefined) continue
    for (const [at, { role, content }] of session.messages.entries()) {
      const text = textOf(content)
      if (text.trim() === '') continue
      messages += 1
      const kind = role === 'user' ? 'message.user' : 'message.assistant'
      const revision = log.commit(
        session.id,
        [{ kind, blocks: [{ type: 'text', text }] }],
        messages,
      )
      places.set(`${session.id}/${at}`, revision)
    }
    log.title(
      session.id,
      textOf(session.messages.find(one => textOf(one.content).trim() !== '').content).slice(0, 60),
    )
  }

const directory = realpathSync(mkdtempSync(join(tmpdir(), 'look-back-')))
// The threads of the index do not keep the process alive.
const alive = setInterval(() => {}, 1000)
const index = createSqliteHistoryIndex({ root: directory })
try {
  const begun = await index.beginRebuild(TENANT, log.sessions().length)
  const { generation } = begun.ok
  const deps = { index, log: log.reader, now: () => 0 }
  for (const session of log.sessions())
    await indexThrough(deps, { tenant: TENANT, generation, session }, log.tail(session))
  await index.adopt(TENANT, generation)
  const { query: limits, search } = LOCAL_HISTORY_SEARCH.policy
  const rankOf = async (item, elsewhere) => {
    const query = {
      scope: { kind: 'tenant' },
      archived: 'all',
      workspace: null,
      from: null,
      to: null,
      kinds: [],
      parts: [],
      modelReadable: 'any',
      content: { kind: 'closest', text: item.text, ...(elsewhere ? { elsewhere } : {}) },
    }
    const compiled = compileQuery(query, limits)
    if (typeof compiled === 'string') throw new Error(`${item.group}: ${compiled}`)
    const asked = { tenant: TENANT, query: compiled, digest: queryDigest(query), cursor: null }
    const began = performance.now()
    const page = await searchHistory(deps, { ...asked, pageSize: 50, limits: search })
    if ('failure' in page) throw new Error(page.failure)
    const right = places.get(`${item.session}/${item.message}`)
    const found = page.ok.hits.findIndex(
      hit => hit.session === item.session && hit.position === right,
    )
    return { rank: found < 0 ? Infinity : found + 1, ms: performance.now() - began }
  }
  const told = (label, ranks) => {
    const within = most =>
      `${Math.round((100 * ranks.filter(({ rank }) => rank <= most).length) / ranks.length)}%`
    const slow = ranks.map(({ ms }) => ms).sort((a, b) => a - b)[Math.floor(ranks.length * 0.95)]
    console.log(
      `${label.padEnd(34)} n=${ranks.length}  @1 ${within(1)}  @10 ${within(10)}  p95 ${slow.toFixed(0)} ms`,
    )
  }
  console.log(`${messages} messages, ${log.sessions().length} sessions`)
  for (const [group, own] of Map.groupBy(items, item => item.group)) {
    const plain = []
    const more = []
    for (const item of own) {
      plain.push(await rankOf(item))
      if (item.elsewhere) more.push(await rankOf(item, item.elsewhere))
    }
    told(`${group}, its own words`, plain)
    if (more.length > 0) told(`${group}, with other words`, more)
  }
} finally {
  await index.close()
  clearInterval(alive)
  rmSync(directory, { recursive: true, force: true })
}
