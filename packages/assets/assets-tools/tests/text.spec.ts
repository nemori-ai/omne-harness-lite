import { memberName } from '@omne-harness/plugin-protocol'
import { describe, expect, it } from 'vitest'
import { assetHead, impactLine, placedLines } from '../src/text.ts'

const weather = {
  point: 'shell.pages',
  key: '',
  id: 'weather',
  title: '天气',
  pointTitle: '一级页面',
} as const

describe('OmneExtensions names a member as memberName does, as the Plugin page does', () => {
  it('in a line of an impact', () => {
    expect(impactLine({ ...weather, mark: '-', of: null, says: '' })).toBe(
      `  - ${memberName(weather)}   `,
    )
    expect(memberName(weather)).toBe('「天气」（一级页面）')
  })

  it('in a line of where it is placed', () => {
    const placed = placedLines({
      kind: 'placed',
      places: [{ ...weather, side: 'client', standing: 'in effect', says: '' }],
      clients: null,
      advice: null,
    })
    expect(placed).toEqual(['places:', `  ${memberName(weather)}   [in effect]`])
  })
})

describe('OmneExtensions show says what each client refused of a plugin lately', () => {
  it('under the client, one line each: when, what, where, what was given, what is allowed', () => {
    const placed = placedLines({
      kind: 'placed',
      places: [],
      clients: [
        {
          label: 'desktop-1, connected',
          says: 'loaded',
          refused: [
            {
              at: '2026-11-28T06:00:00.000Z',
              target: 'weather/v1/look',
              rejection: { at: ['days'], given: '30', allows: 'a whole number from 1 to 7' },
            },
          ],
        },
        { label: 'laptop, connected', says: 'loaded' },
      ],
      advice: null,
    })
    expect(placed).toEqual([
      'places: none',
      'clients:',
      '  desktop-1, connected   loaded',
      '    refused:',
      '      2026-11-28T06:00:00.000Z   weather/v1/look   days is 30; allows a whole number from 1 to 7',
      '  laptop, connected      loaded',
    ])
  })
})

describe('the head of a held extension says who published the version (AS-32)', () => {
  const asset = (publisher?: unknown) =>
    ({
      kind: 'asset',
      row: {
        capability: { category: 'plugin', name: 'weather' },
        version: 'sha256:1',
        enabled: true,
        origin: 'customized',
        summary: null,
        ...(publisher === undefined ? {} : { publisher }),
      },
    }) as never

  it('a person, an agent with its session, not known; an official one says nothing of it', () => {
    expect(assetHead(asset({ kind: 'person', principal: 'p' }))).toEqual([
      'plugin weather   sha256:1   enabled   held by this tenant   published by a person',
    ])
    expect(assetHead(asset({ kind: 'agent', principal: 'p', session: 's-7' }))[0]).toMatch(
      /published by an agent in session s-7$/u,
    )
    expect(assetHead(asset({ kind: 'unknown' }))[0]).toMatch(/published by someone not known$/u)
    expect(assetHead(asset())[0]).toBe('plugin weather   sha256:1   enabled   held by this tenant')
  })
})

describe('OmneExtensions show 把「装上了但出了事」和「没装上」分开说', () => {
  it('每条写明哪一刻、什么时候、哪一处、一句话', () => {
    const placed = placedLines({
      kind: 'placed',
      places: [],
      clients: [
        {
          label: 'desktop-1, connected',
          says: 'loaded',
          failed: [
            {
              at: 'notes.board「pins」',
              moment: 'draw',
              when: '2026-12-15T06:00:00.000Z',
              says: 'Error: FAULT-7f3a',
            },
            {
              at: 'notes.board「pins」/save',
              moment: 'event',
              when: '2026-12-15T06:01:00.000Z',
              says: 'Error: the button did nothing',
            },
          ],
        },
      ],
      advice: null,
    })
    const text = placed.join('\n')
    expect(text).toContain('went wrong:')
    expect(text).toContain('FAULT-7f3a')
    expect(text).toContain('draw')
    expect(text).toContain('the button did nothing')
    expect(text).toContain('event')
    expect(text).not.toContain('refused:')
  })

  it('两样都有时各归各的标题', () => {
    const placed = placedLines({
      kind: 'placed',
      places: [],
      clients: [
        {
          label: 'desktop-1, connected',
          says: 'loaded',
          refused: [
            {
              at: '2026-12-15T05:00:00.000Z',
              target: 'notes/v1/pin',
              rejection: { at: ['text'], given: '7', allows: 'text' },
            },
          ],
          failed: [
            {
              at: 'notes.board「pins」',
              moment: 'port',
              when: '2026-12-15T06:00:00.000Z',
              says: 'the storage did not answer',
            },
          ],
        },
      ],
      advice: null,
    })
    const text = placed.join('\n')
    expect(text).toContain('refused:')
    expect(text).toContain('went wrong:')
    expect(text.indexOf('refused:')).toBeLessThan(text.indexOf('went wrong:'))
  })
})

describe('OmneExtensions show 另列这一份在服务端的最近失败原因', () => {
  const failed = [
    {
      at: 'tool.entry-sources「faulty__」',
      moment: 'call' as const,
      when: '2026-12-15T21:00:00.000Z',
      says: 'FAULT-7f3a: the tool refused to work',
    },
    {
      at: 'tool.entry-sources「faulty__」',
      moment: 'load' as const,
      when: '2026-12-15T20:00:00.000Z',
      says: 'pins.js could not be loaded',
    },
  ]

  it('印成自己的一段，新的在前，带哪一刻与什么时候', () => {
    const text = placedLines({
      kind: 'placed',
      places: [],
      clients: null,
      advice: null,
      failures: failed,
    }).join('\n')
    expect(text).toContain('went wrong:')
    expect(text.indexOf('FAULT-7f3a')).toBeLessThan(text.indexOf('pins.js could not be loaded'))
    expect(text).toContain('call')
    expect(text).toContain('2026-12-15T21:00:00.000Z')
  })

  it('类别给不出时不印这一段，不画成「没有出过错」', () => {
    const text = placedLines({ kind: 'placed', places: [], clients: null, advice: null }).join('\n')
    expect(text).not.toContain('went wrong:')
  })
})
