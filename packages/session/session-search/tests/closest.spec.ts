import { describe, expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type { EntryId, SessionId, SessionRevision } from '@omne-harness/session-contract'
import type { HistoryMeaning, NearestRequest, SearchPage, SearchQuery } from '../src/index.ts'
import { randomCommit, randomQuery, randomText, type Rng } from '../src/testing.ts'
import { S1, S2, S3, TENANT, keysOf, said, world } from './search-support.ts'
import { LIMITS, closest, queryOf, random } from './support.ts'

const SESSIONS = ['s-a', 's-b', 's-c', 's-d', 's-e'] as readonly string[] as readonly SessionId[]
const asked = (text: string, over = {}) => queryOf({ content: closest(text), ...over })
const texts = (page: Awaited<ReturnType<ReturnType<typeof world>['page']>>) =>
  page.hits.map(({ snippet: { before, match, after, rest = [] } }) =>
    [before, match, after, ...rest.flatMap(piece => [piece.match, piece.after])].join(''),
  )

function randomClosest(rng: Rng, top: number) {
  const text = Array.from({ length: 1 + rng.below(4) }, () => randomText(rng, 5)).join(' ')
  const elsewhere = rng.below(2) === 0 ? undefined : `${randomText(rng, 5)} ${randomText(rng, 5)}`
  return { ...randomQuery(rng, top, SESSIONS), content: closest(`${text} 受理`, elsewhere) }
}

type Shape = 'none' | 'partial' | 'building' | 'rebuilding'

async function prepared(seed: number, shape: Shape) {
  const rng = random(seed)
  const w = world()
  const clock = { at: 1000 }
  for (let n = 5 + rng.below(40); n > 0; n -= 1) randomCommit(w.log, rng, clock, SESSIONS)
  for (const session of w.log.sessions()) w.log.archive(session, rng.below(4) === 0)
  const cover = async (generation: number) => {
    for (const session of w.log.sessions()) {
      const upTo = rng.below(Number(w.log.tail(session)) + 1)
      if (upTo > 0) await w.follow(generation, session, String(upTo))
    }
  }
  if (shape === 'partial' || shape === 'rebuilding') await cover(w.index.ready())
  if (shape === 'building' || shape === 'rebuilding') {
    const begun = await w.index.beginRebuild(TENANT, w.log.sessions().length)
    if ('failure' in begun) throw new Error('begin')
    await cover(begun.ok.generation)
  }
  return { w, rng, clock }
}

describe.each(['none', 'partial', 'building', 'rebuilding'] as const)(
  'the closest with the index %s',
  shape => {
    it('are, asked for all of them, every message with one of the words (SH-13)', async () => {
      for (let seed = 1; seed <= 150; seed += 1) {
        const { w, rng, clock } = await prepared(seed * 13, shape)
        for (let turn = 0; turn < 4; turn += 1) {
          const query = randomClosest(rng, clock.at)
          const page = await w.page(query, { pageSize: 10_000 })
          const told = `seed ${seed}, query ${JSON.stringify(query)}`
          expect(page, told).toMatchObject({ complete: true, next: null })
          expect(keysOf([page]).sort(), told).toEqual(w.scan(query))
        }
      }
    })
  },
)

async function indexed(...messages: readonly (readonly [SessionId, string])[]) {
  const w = world()
  const generation = w.index.ready()
  for (const [at, [session, text]] of messages.entries())
    w.log.commit(session, [said(text)], 1000 + at)
  for (const session of w.log.sessions()) await w.follow(generation, session)
  return { w, generation }
}

describe('which of them come first', () => {
  it('is said by the words few messages hold, not by the time', async () => {
    const { w } = await indexed(
      [S1, 'the threshold is forty'],
      ...Array.from({ length: 9 }, (_, at): [SessionId, string] => [S2, `the plan is ${at}`]),
    )
    expect(texts(await w.page(asked('what is the threshold')))[0]).toBe('the threshold is forty')
  })

  it('is said the same way for what the index has not reached', async () => {
    const many = Array.from({ length: 9 }, (_, at): [SessionId, string] => [
      S2,
      `the plan is ${at}`,
    ])
    const { w } = await indexed([S1, 'the threshold was forty'], ...many)
    w.log.commit(S3, [said('the plan is new')], 5000)
    w.log.commit(S1, [said('the threshold is sixty now, no longer forty')], 6000)
    const found = texts(await w.page(asked('threshold forty'), { pageSize: 2 }))
    expect(found.toSorted()).toEqual([
      'the threshold is sixty now, no longer forty',
      'the threshold was forty',
    ])
  })

  it('is the newer of two that come as close', async () => {
    const { w } = await indexed([S1, 'same words'], [S2, 'same words'], [S1, 'same words'])
    const { hits } = await w.page(asked('words'))
    expect(hits.map(hit => hit.at)).toEqual([1002, 1001, 1000])
  })
})

describe('words that stand for those of the asker in another language', () => {
  const messages = [
    [S1, 'the opt-in asks for an email'],
    [S2, '样板要先留邮箱吗'],
    [S3, 'nothing of the kind'],
  ] as const satisfies readonly (readonly [SessionId, string])[]

  it('find what was said in it, beside what the own words find', async () => {
    const { w } = await indexed(...messages)
    expect(texts(await w.page(asked('邮箱')))).toEqual(['样板要先留邮箱吗'])
    const query = queryOf({ content: closest('邮箱', 'email opt-in') })
    expect(texts(await w.page(query)).toSorted()).toEqual([
      'the opt-in asks for an email',
      '样板要先留邮箱吗',
    ])
  })

  it('are not named as words no message holds: the asker did not say them', async () => {
    const { w } = await indexed([S1, 'kernel'])
    const page = await w.page(queryOf({ content: closest('kernel 阈值', 'threshold') }))
    expect(page.nowhere).toEqual(['阈值'])
  })
})

describe('what a search for the closest says of itself', () => {
  it('names the words no message holds, once everything was looked at (SH-13)', async () => {
    const { w } = await indexed([S1, 'we rebuilt the kernel'], [S2, '触发线改成四十'])
    const page = await w.page(asked('Kernel cu13 触发线 阈值'))
    expect(page.nowhere).toEqual(['cu13', '阈值'])
    w.log.commit(S3, [said('cu13')], 9000)
    expect((await w.page(asked('Kernel cu13'))).nowhere).toEqual([])
  })

  it('does not name a word that a message holds a part of', async () => {
    const { w } = await indexed([S1, '触发器'])
    expect((await w.page(asked('触发线 阈值'))).nowhere).toEqual(['阈值'])
  })

  it('says how far a build beside a sound index is, while something was not looked at', async () => {
    const { w } = await indexed([S1, 'kernel'])
    await w.index.beginRebuild(TENANT, 1)
    for (let at = 0; at < 3; at += 1) w.log.commit(S2, [said('kernel')], 2000 + at)
    const { incomplete } = await w.page(asked('kernel'), {
      limits: { scanBytes: 1, tailPageBytes: 1 },
    })
    expect(incomplete).toMatchObject({ reason: 'tail-budget', progress: { indexed: 0, total: 1 } })
  })

  it('names none while something was not looked at, and says what', async () => {
    const { w } = await indexed([S1, 'kernel'])
    for (let at = 0; at < 6; at += 1) w.log.commit(S2, [said(`tail ${at}`)], 2000 + at)
    w.log.commit(S3, [said('late kernel')], 3000)
    const limits = { scanBytes: 1, tailPageBytes: 1 }
    const page = await w.page(asked('kernel nosuch'), { limits })
    expect(page).toMatchObject({ complete: false, nowhere: [], next: null })
    expect(page.incomplete).toMatchObject({ reason: 'tail-budget', behind: 2 })
    expect(page.hits).toHaveLength(1)
    const bare = world()
    bare.log.commit(S1, [said('kernel')], 1)
    bare.log.commit(S1, [said('kernel')], 2)
    const scanned = await bare.page(asked('kernel'), { limits })
    expect(scanned.incomplete).toEqual({
      reason: 'rebuilding',
      behind: 1,
      progress: { indexed: 0, total: 1 },
    })
  })

  it('is one page: a cursor does not go on in it', async () => {
    const { w } = await indexed([S1, 'one'], [S1, 'one'])
    expect((await w.page(asked('one'), { pageSize: 1 })).next).toBeNull()
    const cursor = { query: 'q', generation: 1, frozen: [], tail: null, before: null }
    expect(await w.search(asked('one'), { cursor })).toEqual({ failure: 'cursor-stale' })
  })

  it('is unavailable, not empty, when the index or the log cannot be read', async () => {
    const { w } = await indexed([S1, 'one'])
    w.index.faults.failing = 'unavailable'
    expect(await w.search(asked('one'))).toEqual({ failure: 'unavailable' })
    w.index.faults.failing = null
    w.log.commit(S1, [said('one')], 2)
    w.log.faults.entries = true
    expect(await w.search(asked('one'))).toEqual({ failure: 'unavailable' })
    w.log.faults.sessions = true
    w.log.faults.stamps = true
    expect(await w.search(asked('one'))).toEqual({ failure: 'unavailable' })
    w.index.faults.broken = true
    expect(await w.search(asked('one'))).toEqual({ failure: 'index-broken' })
  })
})

describe('every hit', () => {
  it('carries what its session is called now and whether it is archived', async () => {
    const { w } = await indexed([S1, 'one'], [S2, 'one'])
    w.log.title(S1, 'Kernel notes')
    w.log.archive(S1, true)
    const named = [
      { session: S2, title: null, archived: false },
      { session: S1, title: 'Kernel notes', archived: true },
    ]
    expect((await w.page(asked('one'))).hits).toMatchObject(named)
    const literal = queryOf({ content: { kind: 'literals', all: ['one'], caseSensitive: false } })
    expect((await w.page(literal)).hits).toMatchObject(named)
    for (const hit of (await w.page(asked('one'))).hits) expect(hit).not.toHaveProperty('closeness')
  })
})

describe('beside what finds by meaning', () => {
  const messages = [
    [S1, 'the kernel was rebuilt'],
    [S2, 'the core was compiled again'],
    [S3, 'the kernel is old'],
  ] as const satisfies readonly (readonly [SessionId, string])[]
  const verdict = {
    kind: 'message.user',
    part: 'words',
    segment: 1,
    snippet: { before: '', match: '', after: 'by meaning' },
  } as const
  type Row = readonly [SessionId, string]
  const answering = (...rows: readonly Row[]) => {
    const asked: NearestRequest[] = []
    const meaning: HistoryMeaning = {
      async nearest(request) {
        asked.push(request)
        return succeed(
          rows.map(([session, position], at) => ({
            doc: String((BigInt(1000 + at) << 20n) + 1n),
            session,
            position: position as EntryId,
            revision: '1' as SessionRevision,
            match: verdict,
          })),
        )
      },
    }
    return { asked, meaning }
  }
  const placed = (page: SearchPage) => page.hits.map(hit => hit.session)

  it('puts first what stands high in both orders, and shows the words of what both hold', async () => {
    const { w } = await indexed(...messages)
    const byWords = await w.page(asked('kernel'))
    expect(placed(byWords)).toHaveLength(2)
    const last = byWords.hits[1]!
    const { meaning } = answering([last.session, last.position], [S2, '1'])
    const page = await w.page(asked('kernel'), { meaning })
    expect(placed(page)).toEqual([last.session, byWords.hits[0]!.session, S2])
    expect(page.hits[0]).toEqual(last)
    expect(page.hits[2]!.snippet).toEqual(verdict.snippet)
    expect(page.nowhere).toEqual([])
  })

  it('asks with the text and with how it may have been said, else with what stands for it elsewhere', async () => {
    const { w, generation } = await indexed(...messages)
    const { asked: requests, meaning } = answering()
    const ask = (content: SearchQuery['content'], over = {}) =>
      w.page(queryOf({ content, ...over }), { meaning })
    const scope = { kind: 'sessions', sessions: [S2] }
    await ask({ kind: 'closest', text: '内核', elsewhere: 'kernel', said: ['It was rebuilt.'] })
    await ask({ kind: 'closest', text: '内核', elsewhere: 'kernel' }, { scope })
    await ask({ kind: 'closest', text: '内核' })
    expect(requests.map(({ texts }) => texts)).toEqual([
      ['内核', 'It was rebuilt.'],
      ['内核', 'kernel'],
      ['内核'],
    ])
    expect(requests[1]).toMatchObject({ generation, sessions: [S2], limit: LIMITS.closest.judged })
    expect(requests[0]!.spec).not.toHaveProperty('content')
  })

  it('leaves out what is not in scope', async () => {
    const { w } = await indexed(...messages)
    const { meaning } = answering([S2, '1'])
    const scope = { kind: 'sessions', sessions: [S1] } as const
    const page = await w.page(queryOf({ content: closest('kernel'), scope }), { meaning })
    expect(placed(page)).toEqual([S1])
  })

  it('answers the same as without it where it holds nothing, does not answer, or no index stands (SH-17)', async () => {
    const down: HistoryMeaning = { nearest: async () => fail('unavailable') }
    for (let seed = 1; seed <= 60; seed += 1)
      for (const shape of ['none', 'partial', 'rebuilding'] as const) {
        const { w, rng, clock } = await prepared(seed * 7, shape)
        const query = randomClosest(rng, clock.at)
        const alone = await w.page(query)
        expect(await w.page(query, { meaning: answering().meaning })).toEqual(alone)
        const unanswered = shape === 'none' ? {} : { unanswered: true }
        expect(await w.page(query, { meaning: down })).toEqual({ ...alone, ...unanswered })
      }
    const w = world()
    w.log.commit(S1, [said('kernel')], 1000)
    const { asked: requests, meaning } = answering([S1, '1'])
    expect(placed(await w.page(asked('kernel'), { meaning }))).toEqual([S1])
    expect(requests).toEqual([])
  })
})
