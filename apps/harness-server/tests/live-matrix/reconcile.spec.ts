import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  answered,
  capturedOf,
  changedAt,
  reconcileCaptured,
  reconcileChecks,
  surveyCheck,
  type Sent,
} from './reconcile.ts'
import type { Survey } from './upstream-survey.ts'

const PATH = '/api/v1/messages'
const mark = { cache_control: { type: 'ephemeral', ttl: '5m' } }
const text = (value: string, marked = false) => ({
  type: 'text',
  text: value,
  ...(marked ? mark : {}),
})

// A Messages request as the engine sends it: one tool, one system block, one block for each turn, and the three
// marks the engine places. In these cases the upstream counts a hundred tokens to a block.
function body(turns: readonly string[], model = 'anthropic/m'): string {
  return JSON.stringify({
    model,
    thinking: { type: 'disabled' },
    tools: [{ name: 'lookup', input_schema: { type: 'object' }, ...mark }],
    system: [text('you are careful', true)],
    messages: turns.map((said, index) => ({
      role: index % 2 === 0 ? 'user' : 'assistant',
      content: [text(said, index === turns.length - 1)],
    })),
  })
}

const SECOND = 1000
const at = (ms: number): string => new Date(Date.UTC(2026, 11, 9) + ms).toISOString()
const sent = (
  id: string,
  startedMs: number,
  turns: readonly string[],
  usage: Readonly<{ read: number; write: number }>,
  over: Partial<Sent> = {},
): Sent => ({ id, at: at(startedMs), path: PATH, body: body(turns), ...usage, ...over })

const NONE = { changed: 0, short: 0 }
// Three requests of one session, then one whose history is another: it reads the tools and the system only, and
// its account says the hundred tokens of the turn it could have read went to the change.
const CHAIN: readonly Sent[] = [
  sent('r1', 0, ['one'], { read: 0, write: 300 }, { lost: NONE }),
  sent('r2', 2 * SECOND, ['one', 'ok', 'two'], { read: 300, write: 200 }, { lost: NONE }),
  sent(
    'r3',
    4 * SECOND,
    ['one', 'ok', 'two', 'ok', 'three'],
    { read: 500, write: 200 },
    { lost: NONE },
  ),
  sent(
    'r4',
    6 * SECOND,
    ['another'],
    { read: 200, write: 100 },
    { lost: { changed: 100, short: 0 } },
  ),
]
const with_ = (id: string, over: Partial<Sent>): readonly Sent[] =>
  CHAIN.map(each => (each.id === id ? { ...each, ...over } : each))

describe('the requests a cache cell captured, sent through the cache simulation', () => {
  it('agree where the upstream wrote what the simulation writes and the accounts lost to a change what they lose under it', () => {
    const { rows, red } = reconcileCaptured(CHAIN)
    expect(red).toEqual([])
    expect(rows.map(row => [row.id, row.read, row.wrote, row.changed])).toEqual([
      ['r1', 'equal', true, 'equal'],
      ['r2', 'equal', true, 'equal'],
      ['r3', 'equal', true, 'equal'],
      // Nothing told how many tokens the tools and the system are before this request read them.
      ['r4', 'unsized', true, 'untold'],
    ])
  })

  it('only report a request the upstream read less of, where the account says it fell short of what it kept', () => {
    // The upstream read nothing of an unchanged request: the account calls it lost to the upstream, not to a change.
    const short = reconcileCaptured(
      with_('r2', { read: 0, write: 500, lost: { changed: 0, short: 300 } }),
    )
    expect(short.red).toEqual([])
    expect(short.rows[1]).toEqual({
      id: 'r2',
      read: 'less',
      wrote: true,
      changed: 'equal',
      note: 'the upstream read 0 where the simulation reads 300 at block 3',
    })
  })

  it('are red where the account lost to a change what the simulation reads, and say how much', () => {
    expect(
      reconcileCaptured(with_('r2', { read: 0, write: 500, lost: { changed: 300, short: 0 } })).red,
    ).toEqual([
      'r2: the account lost 300 to a change, and 0 once it reads the 300 the simulation reads',
    ])
    // Part of it fell short of what the change kept: only the rest moves with what is read.
    expect(
      reconcileCaptured(with_('r3', { read: 100, write: 600, lost: { changed: 200, short: 200 } }))
        .red,
    ).toEqual([
      'r3: the account lost 200 to a change, and 0 once it reads the 500 the simulation reads',
    ])
  })

  it('are red where no account of the product answers a request', () => {
    const { lost: _, ...bare } = CHAIN[1]!
    const { red, rows } = reconcileCaptured([CHAIN[0]!, bare, CHAIN[2]!])
    expect(red).toEqual(['r2: no account of the product answers it'])
    expect(rows[1]?.changed).toBe('unanswered')
  })

  it('only report a request that read more than the simulation reads: the traffic of others on the key warms what a session shares', () => {
    const warmed = reconcileCaptured(with_('r1', { read: 200, write: 100 }))
    expect(warmed.red).toEqual([])
    expect(warmed.rows[0]).toEqual({
      id: 'r1',
      read: 'more',
      wrote: true,
      changed: 'untold',
      note: 'the upstream read 200, the simulation nothing',
    })
  })

  it('are red where the upstream wrote and the simulation writes nothing, or the other way, or what was cached up to a mark is not what it was', () => {
    expect(reconcileCaptured(with_('r2', { write: 0 })).red).toEqual([
      'r2: the upstream wrote 0, the simulation up to block 5',
    ])
    // The same request again reads all of it: the simulation writes nothing more.
    const again = [
      ...CHAIN.slice(0, 3),
      sent(
        'r3b',
        5 * SECOND,
        ['one', 'ok', 'two', 'ok', 'three'],
        { read: 700, write: 50 },
        { lost: NONE },
      ),
    ]
    expect(reconcileCaptured(again).red).toEqual([
      'r3b: the upstream wrote 50, the simulation nothing',
    ])
    // Two requests in flight together write the same prefix: it holds the same tokens both times.
    const twice = [
      sent('p1', 0, ['one'], { read: 0, write: 300 }, { answeredAt: at(900), lost: NONE }),
      sent('p2', 100, ['one'], { read: 0, write: 250 }, { answeredAt: at(800), lost: NONE }),
    ]
    expect(reconcileCaptured(twice).red).toEqual([
      'p2: the upstream cached 250 up to block 3, and 300 before',
    ])
  })

  it('let no request read what a request still in flight writes', () => {
    const together = [
      sent('p1', 0, ['one'], { read: 0, write: 300 }, { answeredAt: at(900), lost: NONE }),
      sent('p2', 100, ['one'], { read: 0, write: 300 }, { answeredAt: at(800), lost: NONE }),
      sent('p3', 3 * SECOND, ['one', 'ok', 'two'], { read: 300, write: 200 }, { lost: NONE }),
    ]
    expect(reconcileCaptured(together).red).toEqual([])
    // Without the moments the answers came, the second would be taken to read what the first wrote.
    const unanswered = together.map(each => {
      const { answeredAt: _, ...rest } = each
      return rest
    })
    expect(reconcileCaptured(unanswered).red).toEqual([
      'p2: the upstream wrote 300, the simulation nothing',
    ])
  })

  it('skip a request that is no conversation, and say so', () => {
    const judging = { ...CHAIN[0]!, id: 'j1', body: '{"questions":{}}' }
    const { rows, red } = reconcileCaptured([judging, ...CHAIN])
    expect(red).toEqual([])
    expect(rows[0]).toEqual({
      id: 'j1',
      read: 'skipped',
      wrote: true,
      changed: 'skipped',
      note: 'not a conversation',
    })
  })

  it('become the two checks of a cell: what was written, and what was lost to a change; what was read is told in the detail', () => {
    expect(reconcileChecks(reconcileCaptured(CHAIN))).toEqual([
      {
        name: 'the cache simulation writes what the upstream wrote, request for request',
        holds: true,
        detail: '4 requests',
      },
      {
        name: 'the accounts lose to a change under the cache simulation what they lost under the upstream, request for request',
        holds: true,
        detail:
          '4 requests, 1 the account does not tell of; read: 3 equal, 0 more, 0 less, 1 of a prefix no request sized before',
      },
    ])
    const broken = reconcileChecks(
      reconcileCaptured(with_('r2', { read: 0, write: 0, lost: { changed: 300, short: 0 } })),
    )
    expect(broken.map(check => [check.holds, check.detail])).toEqual([
      [false, 'r2: the upstream wrote 0, the simulation up to block 5'],
      [
        false,
        'r2: the account lost 300 to a change, and 0 once it reads the 300 the simulation reads',
      ],
    ])
    // A cell that captured no conversation has checked nothing.
    expect(reconcileChecks(reconcileCaptured([])).map(check => check.holds)).toEqual([false, false])
  })
})

describe('what an account loses to a change once the upstream reads as the simulation', () => {
  const of = (read: number) => ({ ...CHAIN[0]!, read })
  it.each([
    // read, changed, short, simulated, expected
    [300, 0, 0, 300, 0],
    [300, 100, 50, 300, 100],
    // Reads more under the simulation, past what the change kept: the loss shrinks, down to nothing.
    [100, 200, 0, 250, 50],
    [100, 200, 0, 900, 0],
    // What the change kept is told by what fell short: a read within it moves nothing lost to the change.
    [100, 200, 150, 250, 200],
    [100, 200, 150, 300, 150],
    [100, 200, 150, 200, 200],
    // Reads less under the simulation: what fell short tells that the change kept more than both read.
    [100, 200, 150, 0, 200],
  ])(
    'read %i, lost %i to a change and %i short: at %i it loses %i',
    (read, changed, short, simulated, expected) => {
      expect(changedAt(of(read), { changed, short }, simulated)).toBe(expected)
    },
  )

  it('is not told where the upstream read more and nothing fell short', () => {
    expect(changedAt(of(300), { changed: 100, short: 0 }, 200)).toBeNull()
  })
})

describe('the accounts of the product given to the requests they answer', () => {
  it('go each to the first request that reports the same read and write, and to no second one', () => {
    const bare = CHAIN.map(each => {
      const { lost: _, ...rest } = each
      return rest
    })
    const accounts = [
      { read: 300, write: 200, lost: { changed: 0, short: 7 } },
      { read: 0, write: 300, lost: NONE },
      { read: 0, write: 300, lost: { changed: 1, short: 0 } },
    ]
    expect(answered(bare, accounts).map(each => each.lost)).toEqual([
      NONE,
      { changed: 0, short: 7 },
      undefined,
      undefined,
    ])
  })

  it('go one to a request where two requests report the same read and write, in the order the accounts come', () => {
    const cold = (id: string): Sent => sent(id, 0, ['one'], { read: 0, write: 300 })
    const accounts = [
      { read: 0, write: 300, lost: { changed: 5, short: 0 } },
      { read: 0, write: 300, lost: { changed: 0, short: 9 } },
    ]
    expect(answered([cold('a'), cold('b'), cold('c')], accounts).map(each => each.lost)).toEqual([
      { changed: 5, short: 0 },
      { changed: 0, short: 9 },
      undefined,
    ])
  })
})

describe('the lines a run captured', () => {
  const line = (record: object): string => JSON.stringify(record)
  const usage = (read: number, write: number): string =>
    [
      'event: message_start',
      `data: ${JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 4, cache_read_input_tokens: read, cache_creation_input_tokens: 0 } } })}`,
      '',
      'event: message_delta',
      `data: ${JSON.stringify({ type: 'message_delta', usage: { output_tokens: 3, cache_creation_input_tokens: write } })}`,
      '',
    ].join('\n')
  const url = `https://openrouter.ai${PATH}`

  it('are paired by their exchange into what was sent, when, and what the upstream said it read and wrote', () => {
    const lines = [
      line({ exchange: 1, at: at(0), url, part: 'request', body: body(['one']) }),
      line({ exchange: 2, at: at(100), url, part: 'request', body: body(['two']) }),
      line({
        exchange: 2,
        at: at(700),
        part: 'response',
        status: 200,
        complete: true,
        body: usage(200, 100),
      }),
      line({
        exchange: 1,
        at: at(900),
        part: 'response',
        status: 200,
        complete: true,
        body: usage(0, 300),
      }),
    ].join('\n')
    expect(capturedOf(`${lines}\n`)).toEqual([
      {
        id: '1',
        at: at(0),
        answeredAt: at(900),
        path: PATH,
        body: body(['one']),
        read: 0,
        write: 300,
      },
      {
        id: '2',
        at: at(100),
        answeredAt: at(700),
        path: PATH,
        body: body(['two']),
        read: 200,
        write: 100,
      },
    ])
  })

  it('leave out an exchange that was refused, never answered, withheld, or reported no usage', () => {
    const lines = [
      line({ exchange: 1, at: at(0), url, part: 'request', body: body(['one']) }),
      line({ exchange: 1, at: at(1), part: 'response', status: 400, complete: true, body: '{}' }),
      line({ exchange: 2, at: at(2), url, part: 'request', body: body(['two']) }),
      line({ exchange: 3, at: at(3), url, part: 'request', body: null, withheld: 'secret-like' }),
      line({
        exchange: 3,
        at: at(4),
        part: 'response',
        status: 200,
        complete: true,
        body: usage(0, 1),
      }),
      line({ exchange: 4, at: at(5), url, part: 'request', body: body(['four']) }),
      line({
        exchange: 4,
        at: at(6),
        part: 'response',
        status: 200,
        complete: true,
        body: 'data: {}\n',
      }),
      line({ exchange: 5, at: at(7), url, part: 'request', body: body(['five']) }),
      line({
        exchange: 5,
        at: at(8),
        part: 'response',
        status: 200,
        complete: true,
        body: usage(0, 300),
      }),
    ].join('\n')
    expect(capturedOf(lines).map(each => each.id)).toEqual(['5'])
    expect(capturedOf('')).toEqual([])
  })

  it('read the usage an upstream of another interface reports', () => {
    const chat = `data: ${JSON.stringify({ usage: { prompt_tokens: 900, prompt_tokens_details: { cached_tokens: 600, cache_write_tokens: 0 } } })}\n\n`
    const lines = [
      line({
        exchange: 1,
        at: at(0),
        url: 'https://openrouter.ai/api/v1/chat/completions',
        part: 'request',
        body: '{"model":"openai/m","messages":[]}',
      }),
      line({ exchange: 1, at: at(1), part: 'response', status: 200, complete: true, body: chat }),
    ].join('\n')
    expect(capturedOf(lines)).toMatchObject([
      { path: '/api/v1/chat/completions', read: 600, write: 0 },
    ])
  })
})

describe('the check the upstream cell carries of its own survey', () => {
  const recorded = JSON.parse(
    readFileSync(new URL('../lab/fixtures/upstream-cache-survey.json', import.meta.url), 'utf8'),
  ) as Survey

  it('holds where the simulation reads and writes what the upstream did, request for request', () => {
    expect(surveyCheck(recorded)).toEqual({
      name: 'the cache simulation reads and writes what the upstream did, request for request',
      holds: true,
      detail: '14 requests',
    })
  })

  it('is broken by one request the upstream read otherwise, and names it', () => {
    const moved = {
      ...recorded,
      exchanges: recorded.exchanges.map(each => (each.id === 'f1' ? { ...each, read: 7 } : each)),
    }
    const check = surveyCheck(moved)
    expect(check.holds).toBe(false)
    expect(check.detail).toMatch(/^f1: the upstream read 7, the simulation 0 at block /u)
  })

  it('is broken by a survey of no request', () => {
    expect(surveyCheck({ ...recorded, exchanges: [] })).toMatchObject({
      holds: false,
      detail: 'no request was sent',
    })
  })
})
