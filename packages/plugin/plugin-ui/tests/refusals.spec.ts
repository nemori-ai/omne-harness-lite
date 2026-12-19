import { describe, expect, it } from 'vitest'
import type { Trouble } from '@omne-harness/shell-contract'
import { handedEntries, runtimeText } from '../src/install.ts'
import { createRefusals, failuresOf, troublesOf } from '../src/refusals.ts'
import { beforeRevisionFour, beforeRevisionThree, reportsOf, type Reported } from '../src/report.ts'

const why = (given: string) => ({ at: ['city'], given, allows: 'a city the service knows' })

describe('what a plugin was refused lately', () => {
  it('keeps the last twenty of each plugin, tells each one, and a load of it again starts empty', () => {
    let told = 0
    let tick = 0
    const refusals = createRefusals(
      () => `2026-11-28T00:00:${String(tick++).padStart(2, '0')}Z`,
      () => void (told += 1),
    )
    for (let at = 0; at < 25; at += 1) refusals.note('weather', 'weather/v1/look', why(`"${at}"`))
    refusals.note('notes', 'notes/v1/add', why('"x"'))
    expect(told).toBe(26)
    const kept = refusals.of('weather')
    expect(kept).toHaveLength(20)
    expect(kept[0]).toEqual({
      at: '2026-11-28T00:00:05Z',
      target: 'weather/v1/look',
      rejection: why('"5"'),
    })
    expect(kept.at(-1)?.rejection.given).toBe('"24"')
    refusals.clear('weather')
    expect(refusals.of('weather')).toEqual([])
    expect(refusals.of('notes')).toHaveLength(1)
  })

  it('is said of each plugin that has any, and not said to a server before revision 4', () => {
    const refused = [
      { at: '2026-11-28T00:00:00Z', target: 'weather/v1/look', rejection: why('"P"') },
    ]
    const states = new Map([
      ['weather', { kind: 'loaded', version: 'v1' }],
      ['notes', { kind: 'loaded', version: 'v1' }],
    ] as const)
    const plugins = reportsOf(states as never, [], name => (name === 'weather' ? refused : []))
    expect(plugins).toEqual([
      { name: 'notes', version: 'v1', state: 'loaded', reason: null },
      { name: 'weather', version: 'v1', state: 'loaded', reason: null, refused },
    ])
    const reported: Reported = { plugins, points: [], parts: [] }
    for (const older of [beforeRevisionFour(reported), beforeRevisionThree(reported)])
      expect(older.plugins.every(plugin => !('refused' in plugin))).toBe(true)
  })
})

describe('what the host could not read, as the refused of the plugin that put it', () => {
  const icon = (id: string): Trouble => ({
    point: 'shell.pages',
    key: '',
    id,
    at: ['icon'],
    given: '"weather"',
    allows: 'a name the kit knows',
  })

  it('is said of the plugin that put the item, from the first time it was seen until it is gone', () => {
    const seen = new Map<string, string>()
    let now = '2026-11-28T01:00:00Z'
    const owner = (trouble: Trouble) => (trouble.id === 'weather' ? 'weather' : undefined)
    const first = troublesOf([icon('weather'), icon('home')], owner, seen, () => now)
    expect([...first]).toEqual([
      [
        'weather',
        [
          {
            at: '2026-11-28T01:00:00Z',
            target: 'shell.pages「weather」',
            rejection: { at: ['icon'], given: '"weather"', allows: 'a name the kit knows' },
          },
        ],
      ],
    ])
    now = '2026-11-28T02:00:00Z'
    expect(troublesOf([icon('weather')], owner, seen, () => now).get('weather')?.[0]?.at).toBe(
      '2026-11-28T01:00:00Z',
    )
    expect([...troublesOf([], owner, seen, () => now)]).toEqual([])
    expect(troublesOf([icon('weather')], owner, seen, () => now).get('weather')?.[0]?.at).toBe(
      '2026-11-28T02:00:00Z',
    )
  })
})

describe('what went wrong while the host drew an item, as the failures of the plugin that put it', () => {
  const thrown = (moment: 'draw' | 'event'): Trouble => ({
    point: 'shell.pages',
    key: '',
    id: 'weather',
    at: [],
    given: 'Error: the plugin drew nothing',
    allows: 'a drawing that draws without throwing',
    moment,
  })
  const owner = () => 'weather'

  it('is a failure of that moment, not a refusal: it was loaded, and then it went wrong', () => {
    const told = failuresOf([thrown('draw')], owner, new Map(), () => '2026-11-28T01:00:00Z')
    expect([...told]).toEqual([
      [
        'weather',
        [
          {
            point: 'shell.pages',
            key: '',
            id: 'weather',
            moment: 'draw',
            when: '2026-11-28T01:00:00Z',
            says: 'Error: the plugin drew nothing',
          },
        ],
      ],
    ])
  })

  it('leaves the troubles that are about reading an item where they were, as refusals', () => {
    const { moment: _moment, ...rest } = thrown('draw')
    const unreadable = { ...rest, at: ['icon'] }
    const seen = new Map<string, string>()
    expect([...failuresOf([unreadable], owner, seen, () => 'now')]).toEqual([])
    expect(troublesOf([unreadable], owner, seen, () => 'now').get('weather')).toHaveLength(1)
  })

  it('keeps the time it was first seen, as the refusals do', () => {
    const seen = new Map<string, string>()
    const once = failuresOf([thrown('event')], owner, seen, () => 'first')
    expect(once.get('weather')?.[0]?.when).toBe('first')
    expect(
      failuresOf([thrown('event')], owner, seen, () => 'later').get('weather')?.[0]?.when,
    ).toBe('first')
  })

  it('fills non-empty wire id and says when id or given is empty, and ignores unowned troubles', () => {
    const unowned = failuresOf(
      [
        {
          point: 'shell.icon',
          key: 'sun',
          id: '',
          at: [],
          given: '   ',
          allows: 'ok',
          moment: 'draw',
        },
        {
          point: 'shell.back',
          key: '',
          id: '',
          at: [],
          given: 'boom',
          allows: 'ok',
          moment: 'draw',
        },
      ],
      t => (t.point === 'shell.back' ? undefined : 'weather'),
      new Map(),
      () => 'now',
    )
    expect(unowned.get('weather')).toEqual([
      {
        point: 'shell.icon',
        key: 'sun',
        id: 'sun',
        moment: 'draw',
        when: 'now',
        says: 'it threw',
      },
    ])
    expect(unowned.has(undefined as unknown as string)).toBe(false)
    const seen = new Map<string, string>()
    const t1 = thrown('draw')
    const t2: Trouble = { ...thrown('event'), id: 'other' }
    let tick = 1
    failuresOf(
      [t1, t2],
      () => 'weather',
      seen,
      () => `t${String(tick++)}`,
    )
    expect(seen.size).toBe(2)
    // Next pass has only t2: t1 must be dropped from `seen` so a later reappearance gets a fresh timestamp.
    const second = failuresOf(
      [t2],
      () => 'weather',
      seen,
      () => `t${String(tick++)}`,
    )
    expect(seen.size).toBe(1)
    expect(second.get('weather')?.[0]?.when).toBe('t2')
    const third = failuresOf(
      [t1, t2],
      () => 'weather',
      seen,
      () => `t${String(tick++)}`,
    )
    expect(third.get('weather')?.map(f => [f.id, f.when])).toEqual([
      ['weather', 't3'],
      ['other', 't2'],
    ])
    // troublesOf must ignore troubles that carry a runtime moment (`draw` / `event`).
    expect([
      ...troublesOf(
        [t1, t2],
        () => 'weather',
        new Map(),
        () => 'now',
      ),
    ]).toEqual([])
    const unkeyed = failuresOf(
      [
        {
          point: 'shell.back',
          key: '',
          id: '',
          at: [],
          given: 'boom',
          allows: 'ok',
          moment: 'draw',
        },
      ],
      () => 'weather',
      new Map(),
      () => 'now',
    )
    expect(unkeyed.get('weather')?.[0]?.id).toBe('shell.back')
  })

  it('describes the client runtime with and without code, and sorts handed entries strictly by name', () => {
    expect(runtimeText(undefined)).toBe(
      'this tree runs no code of a plugin: data members alone are put here.',
    )
    expect(
      runtimeText({
        given: {},
        load: async () => ({}),
      }),
    ).toBe(
      [
        'A module member is loaded as an ES module in the page, once, when the plugin it belongs to is loaded,',
        'and its named export is called once with one object: the names show gives for each of them.',
        'What it gives back is the item, judged against the rules of the point before it is put.',
        'It is not isolated from the page: it runs with the same rights as the application, so it may reach only',
        'what it is handed and what its own files hold. It gets no network of its own; a server side does.',
        'A package carries .js, .css, .json, .wasm and images (.png, .jpg, .webp, .avif, .svg); no file of',
        'another kind is carried. It is held to no most: not in the number of its files, nor in the size of one.',
        'Drawing throws, or an event handler throws: that one place falls back to what was shipped and the',
        'plugin is told; nothing else of the interface stops.',
      ].join(' '),
    )
    const entries = handedEntries({
      given: {},
      load: async () => ({}),
      entries: [
        { name: 'z', kind: 'value', says: 'last' },
        { name: 'a', kind: 'value', says: 'first' },
      ],
    })
    const names = entries.map(e => e.name)
    expect(names).toEqual([...names].sort())
    expect(names.indexOf('a')).toBeLessThan(names.indexOf('z'))
  })
})
