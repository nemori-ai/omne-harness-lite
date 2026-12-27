import { describe, expect, it, vi } from 'vitest'
import {
  beforeRevisionEight,
  beforeRevisionEleven,
  beforeRevisionFour,
  beforeRevisionSeven,
  beforeRevisionSix,
  beforeRevisionThree,
  createReporter,
  describedOf,
  reportsOf,
  type Reported,
} from '../src/report.ts'

const tick = (): Promise<void> => new Promise(resolve => setTimeout(resolve, 0))
const tree = { points: [], parts: [] }
const of = (...names: string[]): Reported => ({
  ...tree,
  plugins: names.map(name => ({ name, version: 'v1', state: 'loaded', reason: null })),
})

describe('the tree, as the protocol tells it', () => {
  const contract = {
    name: 'shell.tokens',
    title: '令牌',
    tree: 'client',
    arity: 'keyed-one',
    keyFrom: null,
    key: 'a part',
    gives: 'nothing',
    item: { kind: 'data', fields: { tokens: 'object', about: 'string' }, shape: { kind: 'json' } },
    trial: 'Put one, then look at the part: it is drawn with them.',
    example: '{"point":"shell.tokens","key":"<part>","data":{}}',
    resolve: 'most-specific',
    binding: 'run',
    onError: 'the item is refused',
    version: 1,
    revision: 3,
    keys: 'private',
    conformance: null,
    summary: 'Tokens.',
  } as const

  it('gives the rules of each point as plain data, its fields as a list by name, and the member it gives to copy', () => {
    const told = describedOf({
      parts: [],
      points: [{ name: 'shell.tokens', summary: 'Tokens.', contract }],
      troubles: [],
    })
    expect(told).toEqual({
      parts: [],
      points: [
        {
          name: 'shell.tokens',
          summary: 'Tokens.',
          contract: {
            arity: 'keyed-one',
            keyFrom: null,
            key: 'a part',
            gives: 'nothing',
            item: {
              kind: 'data',
              fields: [
                { name: 'about', kind: 'string' },
                { name: 'tokens', kind: 'object' },
              ],
              shape: '{"kind":"json"}',
            },
            trial: 'Put one, then look at the part: it is drawn with them.',
            resolve: 'most-specific',
            binding: 'run',
            onError: 'the item is refused',
            version: 1,
            revision: 3,
            example: '{"point":"shell.tokens","key":"<part>","data":{}}',
            title: '令牌',
          },
        },
      ],
    })
  })

  it('carries the example and the names the data may use when the point has them', () => {
    const dataKeys = [{ name: '--omne-accent', now: '#1b365d' }]
    const [point] = describedOf({
      parts: [],
      points: [
        {
          name: 'shell.tokens',
          summary: 'Tokens.',
          contract: { ...contract, example: '{}' },
          dataKeys,
        },
      ],
      troubles: [],
    }).points
    expect(point?.contract?.example).toBe('{}')
    expect(point?.dataKeys).toEqual(dataKeys)
  })

  it('says the title of a point to a server at revision 4, and nothing of it to one before', () => {
    const told: Reported = {
      ...describedOf({
        parts: [],
        points: [{ name: 'shell.tokens', summary: 'Tokens.', contract }],
        troubles: [],
      }),
      plugins: [],
    }
    expect(told.points[0]?.contract?.title).toBe('令牌')
    for (const older of [beforeRevisionFour(told), beforeRevisionThree(told)])
      expect(older.points[0]?.contract).not.toHaveProperty('title')
    expect(beforeRevisionFour(told).points[0]?.contract).toEqual(
      expect.objectContaining({ revision: 3, key: 'a part' }),
    )
    const olderEleven = beforeRevisionEleven({
      ...describedOf({
        parts: [],
        points: [{ name: 'shell.tokens', summary: 'Tokens.', contract }],
        ports: [
          { key: 'observe', methods: { watch: { takes: { kind: 'json' }, answers: 'void' } } },
        ],
        troubles: [],
      }),
      plugins: [],
    })
    expect(olderEleven).not.toHaveProperty('ports')
    expect(olderEleven.points[0]?.contract).not.toHaveProperty('trial')
    expect(olderEleven.points[0]?.contract?.item).not.toHaveProperty('shape')
  })
})

describe('the members a shell does not carry, as they are told', () => {
  const loaded = { name: 'clock', version: 'v1', state: 'loaded', reason: null } as const
  const told = (...notCarried: { point: string; key: string; id?: string }[]): Reported => ({
    ...tree,
    form: 'main',
    plugins: [{ ...loaded, notCarried }],
  })

  it('go to a server before revision 8 in elsewhere, which takes no empty key: one with an empty key says it waits for its point', () => {
    const keyed = { point: 'desk.widget', key: 'clock.face' }
    expect(beforeRevisionEight(told(keyed)).plugins).toEqual([{ ...loaded, elsewhere: [keyed] }])
    expect(beforeRevisionEight(told(keyed, { point: 'desk.tray-title', key: '' })).plugins).toEqual(
      [
        {
          ...loaded,
          elsewhere: [keyed],
          state: 'failed',
          reason: 'waits for point desk.widget, point desk.tray-title',
          waiting: ['desk.widget', 'desk.tray-title'],
        },
      ],
    )
    expect(beforeRevisionSeven(told(keyed)).plugins).toEqual([
      {
        ...loaded,
        state: 'failed',
        reason: 'waits for point desk.widget',
        waiting: ['desk.widget'],
      },
    ])
  })
})

describe('why a part is closed, as it is told (C112)', () => {
  it('says why the other depths of a part are closed to a server at revision 6, and nothing of it to one before', () => {
    const closed = { why: 'locked', note: 'On the way to remove a plugin.' } as const
    const part = {
      name: 'shell.sidebar',
      label: '侧栏',
      summary: '一列',
      depths: ['tokens' as const],
      within: null,
    }
    const told: Reported = {
      ...describedOf({
        parts: [
          { ...part, closed },
          { ...part, name: 'notes.title' },
        ],
        points: [],
        troubles: [],
      }),
      plugins: [],
    }
    expect(told.parts.map(each => each.closed)).toEqual([closed, undefined])
    for (const older of [
      beforeRevisionSix(told),
      beforeRevisionFour(told),
      beforeRevisionThree(told),
    ])
      expect(older.parts).toEqual([part, { ...part, name: 'notes.title' }])
  })
})

describe('how the plugins stand, as it is told', () => {
  it('is each plugin that has an outcome, by name: one that is still being loaded is left out', () => {
    expect(
      reportsOf(
        new Map([
          ['zebra', { kind: 'loaded', version: 'v1' }],
          ['mole', { kind: 'held', version: 'v4' }],
          ['aunt', { kind: 'failed', version: 'v2', reason: 'it broke' }],
          ['still', { kind: 'loading', version: 'v3', next: 'keep' }],
        ]),
        [],
      ),
    ).toEqual([
      { name: 'aunt', version: 'v2', state: 'failed', reason: 'it broke' },
      { name: 'mole', version: 'v4', state: 'held', reason: null },
      { name: 'zebra', version: 'v1', state: 'loaded', reason: null },
    ])
  })

  it('says of a loaded plugin where it does not count and with whom, naming every other one', () => {
    const conflicts = [
      {
        point: 'shell.tokens',
        key: 'shell.app',
        by: ['plugin:a', 'plugin:b', 'plugin:c'],
      },
    ]
    const told = reportsOf(
      new Map([
        ['a', { kind: 'loaded', version: 'v1' }],
        ['d', { kind: 'loaded', version: 'v1' }],
      ]),
      conflicts,
    )
    expect(told.map(each => each.reason)).toEqual([
      'shell.tokens shell.app is put as well by plugin:b, plugin:c: neither counts',
      null,
    ])
  })
})

describe('the telling', () => {
  function world() {
    let now = of()
    const sent: Reported[] = []
    const waiting: ((took: boolean) => void)[] = []
    const reporter = createReporter(
      () => now,
      reported =>
        new Promise(resolve => {
          sent.push(reported)
          waiting.push(resolve)
        }),
    )
    const answer = async (took: boolean | 'broke'): Promise<void> => {
      const resolve = waiting.shift()
      if (took === 'broke') resolve?.(Promise.reject(new Error('broke')) as never)
      else resolve?.(took)
      await tick()
    }
    return {
      reporter,
      sent,
      waiting,
      answer,
      set(next: Reported) {
        now = next
      },
    }
  }

  it('tells what there is when it is touched, and not again while that is what the server took', async () => {
    const t = world()
    t.reporter.touch()
    expect(t.sent).toEqual([of()])
    await t.answer(true)
    t.reporter.touch()
    expect(t.sent).toHaveLength(1)
    t.set(of('a'))
    t.reporter.touch()
    expect(t.sent).toEqual([of(), of('a')])
  })

  it.each([false, 'broke'] as const)(
    'tells the same again at the next touch when the server did not take it (%s), and not before',
    async took => {
      const t = world()
      t.reporter.touch()
      await t.answer(took)
      expect(t.sent).toHaveLength(1)
      t.reporter.touch()
      expect(t.sent).toEqual([of(), of()])
    },
  )

  it('tells one at a time: what changed while a telling was on its way is told right after that one was taken', async () => {
    const t = world()
    t.reporter.touch()
    t.set(of('a'))
    t.reporter.touch()
    t.set(of('a', 'b'))
    t.reporter.touch()
    expect(t.sent).toHaveLength(1)
    expect(t.waiting).toHaveLength(1)
    await t.answer(true)
    expect(t.sent).toEqual([of(), of('a', 'b')])
    await t.answer(true)
    expect(t.sent).toHaveLength(2)
  })

  it('tells nothing once it is stopped, not even what waited behind a telling on its way', async () => {
    const t = world()
    t.reporter.touch()
    t.set(of('a'))
    t.reporter.stop()
    await t.answer(true)
    t.reporter.touch()
    expect(t.sent).toHaveLength(1)
  })
})

describe('one telling at a time', () => {
  it('what was on its way when the server started over does not count as told', async () => {
    const answers: ((took: boolean) => void)[] = []
    const reporter = createReporter(
      () => ({ plugins: [], parts: [], points: [] }),
      () => new Promise(resolve => void answers.push(resolve)),
    )
    reporter.touch()
    reporter.anew()
    reporter.touch()
    expect(answers).toHaveLength(1)
    answers[0]?.(true)
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[1]?.(true)
    await new Promise(resolve => setTimeout(resolve, 0))
    reporter.touch()
    expect(answers).toHaveLength(2)
  })
})
