// The search of the product over an index of given conversations, for the benches beside it.
import { mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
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
const { createSqliteHistoryIndex, createSqliteHistoryMeaning } = await load(
  'packages/session/session-search-sqlite/dist/index.js',
)
const { testingTenant } = await load('packages/session/session-contract/dist/testing.js')
const { LOCAL_HISTORY_SEARCH } = await load('apps/harness-server/dist/local/operator-defaults.js')
const { LOCAL_HISTORY_MEANING } = await load(
  'apps/harness-server/dist/local/history-meaning-defaults.js',
)

export const lines = text =>
  text
    .split('\n')
    .filter(Boolean)
    .map(line => JSON.parse(line))
const textOf = ({ before, match, after, rest = [] }) =>
  before + match + after + rest.map(piece => piece.match + piece.after).join('')
const TENANT = testingTenant('org_h1st0rysearch0000000000000', 'acc_h1st0rysearch0000000000000')
const KINDS = { user: 'message.user', assistant: 'message.assistant' }

/** sessionsFile: { id, title, messages: [{ role, text }] } a line, packed. The index is made in `directory` when it is empty, and kept. */
export async function searching(sessionsFile, directory, modelDirectory) {
  const log = createMemoryLog()
  const places = new Map()
  let messages = 0
  for (const { id, title, messages: said } of lines(
    gunzipSync(readFileSync(sessionsFile)).toString('utf8'),
  )) {
    for (const [at, { role, text }] of said.entries()) {
      if (text.trim() === '') continue
      messages += 1
      const entry = { kind: KINDS[role] ?? 'message.tool', blocks: [{ type: 'text', text }] }
      places.set(`${id} ${log.commit(id, [entry], messages)}`, at)
    }
    log.title(id, title)
  }
  mkdirSync(directory, { recursive: true })
  // The threads of the index do not keep the process alive.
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
  if ((await index.state(TENANT)).kind === 'absent') {
    const { generation } = (await index.beginRebuild(TENANT, log.sessions().length)).ok
    for (const session of log.sessions())
      await indexThrough(deps, { tenant: TENANT, generation, session }, log.tail(session))
    await index.adopt(TENANT, generation)
  }
  const began = performance.now()
  await meaning.follow(TENANT)
  const size = pattern =>
    readdirSync(directory, { recursive: true })
      .filter(name => pattern.test(name))
      .reduce((sum, name) => sum + statSync(join(directory, name)).size, 0) / 1e6
  console.log(
    `${messages} messages, ${log.sessions().length} sessions; index ${size(/g\d+\.db$/u).toFixed(1)} MB, vectors ${size(/n\d+\.db$/u).toFixed(1)} MB, taken in in ${((performance.now() - began) / 1000).toFixed(1)} s`,
  )
  const { query, search: spends } = LOCAL_HISTORY_SEARCH.policy
  // A question is asked in some of the conversations, which stand for the whole of a history.
  // `LIMITS`: other numbers for the closest, to try them; else those of the release.
  const closest = { ...query.closest, ...JSON.parse(process.env.LIMITS ?? '{}') }
  const limits = { ...query, closest, maxScopeSessions: 1e6 }
  return {
    /** asked: { sessions, text, elsewhere?, said? }. The hits by the number of their message, nearest first. */
    async search({ sessions, ...content }, byMeaning, pageSize = 50) {
      const spec = {
        scope: { kind: 'sessions', sessions },
        archived: 'all',
        workspace: null,
        from: null,
        to: null,
        kinds: [],
        parts: [],
        modelReadable: 'any',
        content: { kind: 'closest', ...content },
      }
      const compiled = compileQuery(spec, limits)
      if (typeof compiled === 'string') return { refused: compiled }
      const asked = {
        tenant: TENANT,
        query: compiled,
        digest: queryDigest(spec),
        cursor: null,
        pageSize,
        limits: spends,
      }
      const start = performance.now()
      const page = await searchHistory({ ...deps, ...(byMeaning ? { meaning } : {}) }, asked)
      const ms = Math.round(performance.now() - start)
      if ('failure' in page || page.ok.unanswered) throw new Error(`no answer to ${content.text}`)
      const hits = page.ok.hits.map(({ session, position, snippet, title, kind }) => ({
        session,
        at: places.get(`${session} ${position}`),
        title,
        kind,
        snippet,
        text: textOf(snippet),
      }))
      return { ms, hits, nowhere: page.ok.nowhere }
    },
    async close() {
      await meaning.close()
      await index.close()
      clearInterval(alive)
    },
  }
}
