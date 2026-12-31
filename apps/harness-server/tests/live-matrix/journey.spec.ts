import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { succeed } from '@omne-harness/operation-result'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import { judgeCallConditions } from '../../src/entry/command-conditions.ts'
import {
  CLOSING_TURN,
  FORK_TURN,
  forkOf,
  isTold,
  journeyFiles,
  journeyOptions,
  journeyReport,
  readingTurn,
  readingsOf,
  refusedCommandOf,
  refusedIn,
  repeatedOf,
  walk,
  type JourneyRequest,
  type Refused,
  type Walker,
} from './journey.ts'
import { commandReads } from '../support/command-reads.ts'

const MODEL = 'anthropic/m'
const NONE = { declared: 0, expired: 0, upstream: 0, unexplained: 0 }
const request = (over: Partial<JourneyRequest> = {}): JourneyRequest => ({
  chain: 'main',
  at: '2026-12-09T00:00:00Z',
  purpose: 'main',
  input: 10,
  read: 0,
  written: 100,
  lost: NONE,
  costUsd: 0.01,
  outcome: 'completed',
  ...over,
})

describe('the options of the real journey', () => {
  it('are refused without a budget, with one that is not positive, and without a place for what it captures', () => {
    expect(() => journeyOptions(['--out', '/o'], MODEL)).toThrow(
      '--budget-usd <dollars> is required and must be positive',
    )
    for (const budget of ['0', '-1', 'much'])
      expect(() => journeyOptions(['--budget-usd', budget, '--out', '/o'], MODEL)).toThrow(
        '--budget-usd <dollars> is required and must be positive',
      )
    expect(() => journeyOptions(['--budget-usd', '3'], MODEL)).toThrow(
      '--out <directory> is required',
    )
  })

  it('take the model, the share a compaction is due at and the number of files, each with its default', () => {
    expect(journeyOptions(['--budget-usd', '3', '--out', '/o'], MODEL)).toEqual({
      budgetUsd: 3,
      out: '/o',
      model: MODEL,
      triggerPercent: '30',
      files: 24,
    })
    expect(
      journeyOptions(
        [
          '--files',
          '6',
          '--trigger-percent',
          '20',
          '--model',
          'x/y',
          '--out',
          '/p',
          '--budget-usd',
          '0.5',
        ],
        MODEL,
      ),
    ).toEqual({ budgetUsd: 0.5, out: '/p', model: 'x/y', triggerPercent: '20', files: 6 })
  })

  it('refuse an argument they do not know, a flag without its value, and a number of files that is none', () => {
    expect(() => journeyOptions(['--budget', '3'], MODEL)).toThrow('unknown argument --budget')
    expect(() => journeyOptions(['--out'], MODEL)).toThrow('--out needs a value')
    for (const files of ['0', '2.5', 'x'])
      expect(() =>
        journeyOptions(['--budget-usd', '3', '--out', '/o', '--files', files], MODEL),
      ).toThrow('--files must be a whole number')
  })
})

describe('the files of the journey', () => {
  it('are the same in every run: the big ones by their number, and the small one the fork counts in', () => {
    const files = journeyFiles(24)
    expect(Object.keys(files)).toHaveLength(25)
    expect(files['big-01.txt']?.split('\n')[0]).toBe(
      '1-1 pass input depth quick heap space shell leaf key heap',
    )
    expect(files['big-24.txt']?.trimEnd().split('\n').at(-1)).toBe(
      '24-800 log tree sort index index round best pivot heap log',
    )
    const digest = (name: string): string =>
      createHash('sha256')
        .update(files[name] ?? '')
        .digest('hex')
        .slice(0, 20)
    expect([digest('big-01.txt'), digest('big-24.txt')]).toEqual([
      'a4426a84c1d5de8127db',
      '1a9aac92b613b926cc99',
    ])
    expect(files['small.txt']).toBe('alpha compare beta compare gamma\ncompare delta\n')
    expect(Object.keys(journeyFiles(2))).toEqual(['big-01.txt', 'big-02.txt', 'small.txt'])
  })
})

// A walker that answers each turn with the requests a list gives for it, and remembers what was said.
function scripted(turns: readonly (readonly JourneyRequest[])[], refused: readonly Refused[] = []) {
  const said: string[] = []
  const requests: JourneyRequest[] = []
  const walker: Walker = {
    say: async text => {
      requests.push(...(turns[said.length] ?? []))
      said.push(text)
    },
    requests: async () => [...requests],
    refused: async () => refused,
  }
  return { walker, said }
}
const ASK: Refused = { session: 'ses-child', chain: 'child', tool: 'Ask', command: 'ask' }
const SEND: Refused = { session: 'ses-main', chain: 'main', tool: 'Notifications', command: 'send' }
const REPORT: Refused = { session: 'ses-main', chain: 'main', tool: 'Report', command: null }
const SUMMARY = request({ purpose: 'summary' })
const CHILD = request({ chain: 'child' })

describe('the walk of the journey', () => {
  it('reads files turn after turn until a compaction, then forks and closes, and has walked all of it', async () => {
    const { walker, said } = scripted([
      [request()],
      [request(), SUMMARY],
      [request(), CHILD],
      [request()],
    ])
    const walked = await walk(walker, { budgetUsd: 1, files: 24 })
    expect(said).toEqual([readingTurn(1), readingTurn(3), FORK_TURN, CLOSING_TURN])
    expect(readingTurn(3)).toContain('big-03.txt、big-04.txt')
    expect(walked).toMatchObject({ outcome: 'walked', missing: [], turns: 4 })
    expect(walked.spentUsd).toBeCloseTo(0.06, 10)
    expect(walked.requests).toHaveLength(6)
  })

  it('gives up on a compaction once the files are read, forks and closes all the same, and says what it did not reach', async () => {
    const { walker, said } = scripted([[request()], [request()], [request()], [request()]])
    const walked = await walk(walker, { budgetUsd: 1, files: 4 })
    expect(said).toEqual([readingTurn(1), readingTurn(3), FORK_TURN, CLOSING_TURN])
    expect(walked).toMatchObject({ outcome: 'not-reached', missing: ['compaction', 'fork'] })
    const forked = scripted([[request()], [request(), CHILD], [request()]])
    expect(await walk(forked.walker, { budgetUsd: 1, files: 1 })).toMatchObject({
      outcome: 'not-reached',
      missing: ['compaction'],
      turns: 3,
    })
    const compacted = scripted([[SUMMARY], [request()], [request()]])
    expect(await walk(compacted.walker, { budgetUsd: 1, files: 24 })).toMatchObject({
      outcome: 'not-reached',
      missing: ['fork'],
    })
  })

  it('starts a turn only while what was spent and the dearest turn so far stay within the budget', async () => {
    const dear = (costUsd: number) => [request({ costUsd })]
    // Spent 0.3 and 0.4: a third turn as dear as the second would pass 1.
    const { walker, said } = scripted([dear(0.3), dear(0.4), dear(0.1)])
    const walked = await walk(walker, { budgetUsd: 1, files: 24 })
    expect(said).toHaveLength(2)
    expect(walked).toMatchObject({ outcome: 'stopped', turns: 2, missing: [] })
    expect(walked.spentUsd).toBeCloseTo(0.7, 10)
    // Just within: 0.3 + 0.4 + 0.4 is 1.1 over a budget of 1.1.
    const within = scripted([dear(0.3), dear(0.4), dear(0.1)])
    expect((await walk(within.walker, { budgetUsd: 1.1, files: 24 })).turns).toBe(3)
    // The fork and the closing turn are held to the budget as well.
    const late = scripted([[SUMMARY], dear(0.6)])
    expect(await walk(late.walker, { budgetUsd: 1, files: 24 })).toMatchObject({
      outcome: 'stopped',
      turns: 2,
    })
  })

  it('stops once a request reports no cost: what was spent is not known', async () => {
    const { walker, said } = scripted([[request({ costUsd: null })], [request()]])
    const walked = await walk(walker, { budgetUsd: 100, files: 24 })
    expect(said).toHaveLength(1)
    expect(walked).toMatchObject({ outcome: 'stopped', spentUsd: null, turns: 1 })
  })

  it('hands back the calls that were refused, read once the walk is over, however it ends', async () => {
    const turns = [[request()], [request(), SUMMARY], [request(), CHILD], [request()]]
    const all = scripted(turns, [ASK, SEND, ASK])
    expect((await walk(all.walker, { budgetUsd: 1, files: 24 })).refused).toEqual([ASK, SEND, ASK])
    const none = scripted(turns)
    expect((await walk(none.walker, { budgetUsd: 1, files: 24 })).refused).toEqual([])
    const stopped = scripted([[request({ costUsd: null })]], [SEND])
    expect(await walk(stopped.walker, { budgetUsd: 1, files: 24 })).toMatchObject({
      outcome: 'stopped',
      refused: [SEND],
    })
  })
})

describe('the calls of a journey that were refused', () => {
  const closed = async (definition: unknown, command: string | null): Promise<string> => {
    const verdict = await judgeCallConditions(
      commandReads(async () =>
        succeed({
          attendance: 'unattended',
          humanInteraction: false,
          child: false,
          deepest: true,
        }),
      ),
      { principal: 'p', tenant: 't', session: 's' } as never,
      definition as ToolDefinition,
      command,
    )
    if (verdict.kind !== 'closed') throw new Error(`the call is ${verdict.kind}`)
    return verdict.answer
  }
  const tool = {
    kind: 'commands',
    name: 'Notifications',
    commands: [{ name: 'send', conditions: ['person-present', 'person-answers'] }],
  }
  const fn = { kind: 'function', name: 'Report', conditions: ['dispatched'] }

  it('are known by what the release answers a call of a closed command, with its tool and command', async () => {
    expect(refusedCommandOf(await closed(tool, 'send'))).toEqual({
      tool: 'Notifications',
      command: 'send',
    })
    expect(refusedCommandOf(await closed(fn, null))).toEqual({ tool: 'Report', command: null })
  })

  it('are no other result of a tool: one that ran, one that failed, one that only quotes the answer', async () => {
    const answer = await closed(tool, 'send')
    for (const text of ['', 'sent', 'ERROR: denied', `read:\n${answer}`, `He said: ${answer}`])
      expect(refusedCommandOf(text)).toBeNull()
  })

  it('are read from the tool results of a session, in their order, under its name and chain', async () => {
    const result = (text: string) => ({
      kind: 'message.tool',
      payload: { message: { content: [{ kind: 'text', text }] } },
    })
    const entries = [
      {
        kind: 'message.user',
        payload: { content: [{ kind: 'text', text: await closed(fn, null) }] },
      },
      result(await closed(tool, 'send')),
      result('sent'),
      result(await closed(fn, null)),
    ]
    expect(refusedIn(entries, 'ses-main', 'main')).toEqual([SEND, REPORT])
    expect(refusedIn([], 'ses-main', 'main')).toEqual([])
  })

  it('count as repeated when one session was refused the same command more than once', () => {
    const elsewhere: Refused = { ...ASK, session: 'ses-other' }
    expect(repeatedOf([ASK, SEND, REPORT, ASK, elsewhere, REPORT, ASK])).toEqual([
      { ...ASK, times: 3 },
      { ...REPORT, times: 2 },
    ])
    expect(repeatedOf([ASK, elsewhere, SEND, { ...SEND, command: 'inbox' }])).toEqual([])
    expect(repeatedOf([])).toEqual([])
  })
})

const WALKED = {
  outcome: 'walked',
  missing: [],
  turns: 4,
  spentUsd: 0.5,
  refused: [ASK, SEND, ASK, REPORT],
  requests: [
    request({ at: '2026-12-09T00:00:01Z', read: 0, written: 1000 }),
    request({ at: '2026-12-09T00:00:02Z', read: 1000, written: 200, purpose: 'summary' }),
    request({
      at: '2026-12-09T00:00:03Z',
      read: 300,
      written: 500,
      lost: { declared: 600, expired: 0, upstream: 0, unexplained: 0 },
    }),
    request({
      at: '2026-12-09T00:00:05Z',
      chain: 'child',
      read: 0,
      written: 900,
      lost: { declared: 700, expired: 40, upstream: 50, unexplained: 10 },
    }),
    request({ at: '2026-12-09T00:00:04Z', read: 800, written: 60 }),
    request({ at: '2026-12-09T00:00:06Z', read: 860, written: 30, lost: null, costUsd: 0.2 }),
  ],
} as const

describe('the readings of a journey', () => {
  it('are named as the offline suite names them, over the requests with a measured account', () => {
    expect(readingsOf(WALKED)).toEqual([
      { name: 'hit efficiency', value: 2100 / 3500 },
      { name: 'hit efficiency, the session itself', value: 2100 / 2700 },
      { name: 'cache read', value: 2100 },
      { name: 'cache lost for a reason given', value: 1300 },
      { name: 'cache lost as expired', value: 40 },
      { name: 'cache lost to the upstream', value: 50 },
      { name: 'cache lost for no reason given', value: 10 },
      { name: 'cache written', value: 2660 },
      { name: 'requests', value: 6 },
      { name: 'requests with no measured account', value: 1 },
      { name: 'read by the first request of the forked session', value: 0 },
      { name: 'left to it by the call it continues', value: 800 },
      { name: 'keep-alives sent', value: 0 },
      { name: 'keep-alives, cache read', value: 0 },
      { name: 'keep-alives, cost USD, those with an account', value: 0 },
      { name: 'keep-alives still pending', value: 0 },
      { name: 'keep-alives that ended with no cost', value: 0 },
      { name: 'calls of a refused command', value: 4 },
      { name: 'commands refused more than once in one session', value: 1 },
      { name: 'cost reported by the upstream, USD', value: 0.5 },
    ])
    // A chain kept warm: the keep-alives are counted on their own, and the ratios do not count them at all.
    const kept = { ...WALKED.requests[0], keepAlive: true as const, read: 700, costUsd: 0.002 }
    const warm = readingsOf({ ...WALKED, requests: [...WALKED.requests, kept] })
    expect(warm.filter(reading => reading.name.startsWith('keep-alives'))).toEqual([
      { name: 'keep-alives sent', value: 1 },
      { name: 'keep-alives, cache read', value: 700 },
      { name: 'keep-alives, cost USD, those with an account', value: 0.002 },
      { name: 'keep-alives still pending', value: 0 },
      { name: 'keep-alives that ended with no cost', value: 0 },
    ])
    // One Model gave up before it went out ended with no cost, and is no lost account; one that never ended is.
    // What either would have cost is not guessed.
    const givenUp = { ...kept, costUsd: null, lost: null, outcome: 'failed' as const }
    const open = { ...givenUp, outcome: 'pending' as const }
    const waiting = readingsOf({
      ...WALKED,
      requests: [...WALKED.requests, kept, givenUp, givenUp, open],
    })
    expect(waiting.filter(reading => reading.name.startsWith('keep-alives'))).toEqual([
      { name: 'keep-alives sent', value: 4 },
      { name: 'keep-alives, cache read', value: 2800 },
      { name: 'keep-alives, cost USD, those with an account', value: 0.002 },
      { name: 'keep-alives still pending', value: 1 },
      { name: 'keep-alives that ended with no cost', value: 2 },
    ])
    // Neither is waited for as if a cost were to come: only the one that has not ended is.
    expect(isTold(kept)).toBe(true)
    expect(isTold(givenUp)).toBe(true)
    expect(isTold(open)).toBe(false)
    expect(isTold({ ...WALKED.requests[0], costUsd: null, outcome: 'failed' })).toBe(false)
    const same = (readings: readonly { name: string; value: number | null }[]) =>
      readings.filter(reading => !reading.name.startsWith('keep-alives'))
    expect(same(warm)).toEqual(same(readingsOf(WALKED)))
    expect(readingsOf({ ...WALKED, requests: [] }).slice(0, 2)).toEqual([
      { name: 'hit efficiency', value: null },
      { name: 'hit efficiency, the session itself', value: null },
    ])
  })

  it('take what was left to the forked session from the account of its first request: what it read and all it lost', () => {
    expect(forkOf(WALKED.requests)).toEqual({ read: 0, left: 800 })
    const later = request({
      chain: 'child',
      at: '2026-12-09T00:00:09Z',
      read: 5,
      lost: { declared: 1, expired: 0, upstream: 0, unexplained: 0 },
    })
    const read = request({
      chain: 'child',
      at: '2026-12-09T00:00:07Z',
      read: 900,
      lost: { declared: 0, expired: 0, upstream: 30, unexplained: 0 },
    })
    expect(forkOf([later, ...WALKED.requests.filter(each => each.chain === 'main'), read])).toEqual(
      {
        read: 900,
        left: 930,
      },
    )
    expect(forkOf(WALKED.requests.filter(each => each.chain === 'main'))).toBeNull()
    // A request without its moment has no place in the order, and one without an account tells nothing.
    expect(forkOf([request({ chain: 'child', at: null })])).toBeNull()
    expect(forkOf([request({ chain: 'child', lost: null })])).toBeNull()
  })
})

describe('the report of a journey', () => {
  const facts = { commit: 'abc1234', model: MODEL, budgetUsd: 3 }

  it('gives every request and the readings once it walked to a compaction and a fork', () => {
    const report = journeyReport(WALKED, facts)
    expect(report.split('\n').slice(0, 4)).toEqual([
      '# The real journey of the cache: walked',
      '',
      '- walked to a compaction and a fork; spent 0.5000 of 3 USD',
      '- Commit `abc1234`, model `anthropic/m`, a real upstream: the traffic of others on the key moves what is read.',
    ])
    expect(report).toContain(
      '| # | chain | purpose | input | cache read | cache written | lost for a reason given | lost as expired | lost to the upstream | lost for no reason given | cost USD |',
    )
    expect(report).toContain('| 4 | child | main | 10 | 0 | 900 | 700 | 40 | 50 | 10 | 0.0100 |')
    expect(report).toContain(
      '| 6 | main | main | 10 | 860 | 30 | unmeasured | unmeasured | unmeasured | unmeasured | 0.2000 |',
    )
    expect(report).toContain('| hit efficiency | 0.6000 |')
    expect(report).toContain('| cache lost for no reason given | 10 |')
    expect(report).toContain('| left to it by the call it continues | 800 |')
    expect(report).toContain('| hit efficiency, the session itself | 0.7778 |')
  })

  it('says how many calls were refused, and lists each command one session was refused more than once', () => {
    const lines = journeyReport(WALKED, facts).split('\n')
    const from = lines.indexOf('## Refused commands')
    expect(lines.slice(from, lines.indexOf('## Readings'))).toEqual([
      '## Refused commands',
      '',
      '- The agent called a command that was refused where it called it 4 times.',
      '- Refused more than once in one session:',
      '',
      '| session | chain | tool | command | times refused |',
      '| --- | --- | --- | --- | --- |',
      '| ses-child | child | Ask | ask | 2 |',
      '',
    ])
    const once = journeyReport({ ...WALKED, refused: [ASK, REPORT] }, facts)
    expect(once).toContain(
      '- The agent called a command that was refused where it called it 2 times.',
    )
    expect(once).toContain('- No command was refused more than once in one session.')
    expect(once).not.toContain('| session | chain |')
    expect(journeyReport({ ...WALKED, refused: [REPORT, REPORT] }, facts)).toContain(
      '| ses-main | main | Report | (the tool) | 2 |',
    )
    expect(journeyReport({ ...WALKED, refused: [] }, facts)).toContain(
      '- The agent called a command that was refused where it called it 0 times.',
    )
  })

  it('says not reached and what, and gives no readings', () => {
    const report = journeyReport({ ...WALKED, outcome: 'not-reached', missing: ['fork'] }, facts)
    expect(report.split('\n').slice(0, 3)).toEqual([
      '# The real journey of the cache: not-reached',
      '',
      '- not reached: fork, after 4 turns; spent 0.5000 of 3 USD. A report short of a scenario is none: no readings are given.',
    ])
    expect(report).not.toContain('## Readings')
    expect(report).not.toContain('## Requests')
    expect(
      journeyReport({ ...WALKED, outcome: 'not-reached', missing: ['compaction', 'fork'] }, facts),
    ).toContain('- not reached: compaction and fork, after')
  })

  it('says where it stopped at the budget, or that a cost was not reported, and gives no readings', () => {
    const stopped = journeyReport({ ...WALKED, outcome: 'stopped', turns: 2 }, facts)
    expect(stopped).toContain(
      '- stopped at the budget after 2 turns: spent 0.5000 of 3 USD, and the dearest turn so far would pass it. No readings are given.',
    )
    expect(stopped).not.toContain('## Readings')
    const none: readonly JourneyRequest[] = WALKED.requests.map((made, at) =>
      at === 1 ? { ...made, costUsd: null } : made,
    )
    const unknown = journeyReport(
      { ...WALKED, outcome: 'stopped', turns: 1, spentUsd: null, requests: none },
      facts,
    )
    expect(unknown).toContain(
      `- stopped after 1 turns: 1 of ${String(none.length)} requests reported no cost (#2 main/summary), so what was spent is not known. No readings are given.`,
    )
  })
})
