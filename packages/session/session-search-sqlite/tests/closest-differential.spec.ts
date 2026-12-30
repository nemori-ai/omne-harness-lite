// @module-tag slow
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { SessionId } from '@omne-harness/session-contract'
import { testingTenant } from '@omne-harness/session-contract/testing'
import {
  compileQuery,
  queryDigest,
  searchHistory,
  type HistoryIndex,
  type SearchPage,
  type SearchQuery,
} from '@omne-harness/session-search'
import {
  createMemoryIndex,
  createMemoryLog,
  indexThrough,
  random,
  randomCommit,
  randomQuery,
  randomText,
  type Rng,
} from '@omne-harness/session-search/testing'
import { createSqliteHistoryIndex, type SqliteHistoryIndex } from '../src/index.ts'

// The closest on the real index against the ones the index in memory gives, which reads every row:
// the same messages in the same order, whatever part of the logs either of them covers.

const TENANT = testingTenant('org_h1st0ryne4r000000000000000', 'acc_h1st0ryne4r000000000000000')
const SESSIONS = ['s-a', 's-b', 's-c', 's-d', 's-e'] as readonly string[] as readonly SessionId[]
const QUERY_LIMITS = {
  maxGramsPerLiteral: 16,
  maxAlternatives: 32,
  maxLiterals: 8,
  maxLiteralLength: 256,
  maxPatternLength: 512,
  maxProgramSize: 4096,
  maxScopeSessions: 64,
  closest: {
    ranking: { k1: 1.2, b: 0.75, usualLength: 1500 },
    judged: 100,
    rowsOfTheRarest: 60_000,
    measuredRows: 4000,
    longTextBytes: 10_000,
    pieces: { own: 48, elsewhere: 96 },
    joining: 10,
  },
}
const LIMITS = {
  candidateBatch: 4,
  timeBudgetMs: 1_000_000,
  maxCandidates: 1_000_000,
  scanBytes: 1_000_000_000,
  tailPageBytes: 300,
  maxFrozen: 64,
}

const roots: string[] = []
const indexes: SqliteHistoryIndex[] = []
afterEach(async () => {
  for (const index of indexes.splice(0)) await index.close()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function sqlite(): SqliteHistoryIndex {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'history-index-near-')))
  roots.push(root)
  const index = createSqliteHistoryIndex({ root })
  indexes.push(index)
  return index
}

function randomClosest(rng: Rng, top: number): SearchQuery {
  const words = Array.from({ length: 1 + rng.below(4) }, () => randomText(rng, 5))
  const more = rng.below(2) === 0 ? {} : { elsewhere: randomText(rng, 9) }
  const content = { kind: 'closest', text: [...words, '受理'].join(' '), ...more } as const
  return { ...randomQuery(rng, top, SESSIONS), content }
}

async function both(seed: number) {
  const log = createMemoryLog()
  const rng = random(seed)
  const clock = { at: 1000 }
  for (let n = 5 + rng.below(40); n > 0; n -= 1) randomCommit(log, rng, clock, SESSIONS)
  for (const session of log.sessions()) log.archive(session, rng.below(4) === 0)
  const covers = log.sessions().map(session => rng.below(Number(log.tail(session)) + 1))
  const searching = async (index: HistoryIndex) => {
    const begun = await index.beginRebuild(TENANT, log.sessions().length)
    if ('failure' in begun) throw new Error('begin')
    const { generation } = begun.ok
    const deps = { index, log: log.reader, now: () => 0 }
    for (const [at, session] of log.sessions().entries())
      if (covers[at]! > 0)
        await indexThrough(
          deps,
          { tenant: TENANT, generation, session },
          String(covers[at]) as never,
        )
    await index.adopt(TENANT, generation)
    return async (query: SearchQuery, pageSize: number): Promise<SearchPage> => {
      const compiled = compileQuery(query, QUERY_LIMITS)
      if (typeof compiled === 'string') throw new Error(compiled)
      const digest = queryDigest(query)
      const asked = { tenant: TENANT, query: compiled, digest, cursor: null, limits: LIMITS }
      const answer = await searchHistory(deps, { ...asked, pageSize })
      if ('failure' in answer) throw new Error(answer.failure)
      return answer.ok
    }
  }
  return { rng, clock, real: await searching(sqlite()), told: await searching(createMemoryIndex()) }
}

describe('the closest on the SQLite index', () => {
  it('are those every row read would give, in the same order (SH-13)', async () => {
    for (let seed = 1; seed <= 40; seed += 1) {
      const { rng, clock, real, told } = await both(seed * 31)
      for (let turn = 0; turn < 8; turn += 1) {
        const query = randomClosest(rng, clock.at)
        const pageSize = 1 + rng.below(12)
        const why = `seed ${seed}, query ${JSON.stringify(query)}`
        expect(await real(query, pageSize), why).toEqual(await told(query, pageSize))
      }
    }
  }, 120_000)
})
