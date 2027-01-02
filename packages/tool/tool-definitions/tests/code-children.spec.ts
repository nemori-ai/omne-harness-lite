import { describe, expect, it } from 'vitest'
import {
  PERSON_TEXT_MAX_BYTES,
  personBlocks,
  previewedLine,
  type ProgramPosition,
  type ProgramTable,
} from '@omne-harness/tool-contract/provider'
import { keptChildren, WrittenPreviews } from '../src/code-children.ts'
import { callsSummary, type AnsweredFailure } from '../src/code-summary.ts'

const at = (ordinal: number, rest: object, target: object = {}): ProgramPosition =>
  ({
    ordinal,
    child: `call-${String(ordinal)}`,
    admission: `admit-${String(ordinal)}`,
    target: { name: 'Files', command: 'read', digest: 'sha256:x', preview: 'a.txt', ...target },
    ...rest,
  }) as unknown as ProgramPosition
const ended = (kind: string, rest: object = {}) => ({
  state: 'retained',
  result: 'v1',
  terminal: { kind },
  effect: { kind: 'occurred' },
  late: false,
  ...rest,
})
const table = (...positions: ProgramPosition[]): ProgramTable => ({ phase: 'sealed', positions })
const failed = (kind: string): AnsweredFailure =>
  ({
    entry: 'Files.read',
    failure: { kind, effect: 'unknown', message: 'no' },
  }) as unknown as AnsweredFailure
const asWritten = { failures: new Map<number, AnsweredFailure>(), previews: { holds: () => true } }
type Kept = Readonly<{ calls: readonly Record<string, unknown>[]; more: number }>
const read = (given: ProgramTable, seen: Parameters<typeof keptChildren>[1] = asWritten) => {
  const kept = keptChildren(given, seen)
  return kept === undefined ? undefined : (JSON.parse(kept.text) as Kept)
}
const medium = (at: number) => ({
  kind: 'image',
  ref: {
    storage: 'media',
    key: `sha256/${'a'.repeat(64)}`,
    mediaType: 'image/png',
    bytes: '1024',
    digest: `sha256:${String(at).padStart(64, '0')}`,
  },
  facts: { kind: 'image', widthPixels: 6, heightPixels: 4 },
})

describe('TL-103 the calls of a program a result keeps for a person', () => {
  it('is none for a program that made none', () => {
    expect(keptChildren(table(), asWritten)).toBeUndefined()
  })

  it('holds the tool, the command, the preview, how it ended and the media of each, and no argument, reference or reason', () => {
    const media = [medium(1)]
    const kept = keptChildren(
      table(
        at(1, ended('completed', { media })),
        at(2, ended('failed'), { name: 'Lookup', command: null, preview: undefined }),
      ),
      asWritten,
    )
    expect(kept?.id).toBe('omne.call-children')
    expect(kept?.text).toBe(
      JSON.stringify({
        calls: [
          {
            ordinal: 1,
            tool: 'Files',
            command: 'read',
            preview: 'a.txt',
            state: 'completed',
            media,
          },
          { ordinal: 2, tool: 'Lookup', command: null, preview: '', state: 'failed' },
        ],
        more: 0,
      }),
    )
  })

  it.each([
    ['completed', ended('completed')],
    ['failed', ended('failed')],
    ['failed', ended('unavailable')],
    ['stopped', ended('interrupted')],
    ['unknown', ended('no-response')],
    ['denied', { state: 'excluded', exclusion: { kind: 'denied', reason: 'no' } }],
    ['failed', { state: 'excluded', exclusion: { kind: 'not-accepted', reason: 'busy' } }],
    ['failed', { state: 'excluded', exclusion: { kind: 'unavailable', reason: 'down' } }],
    ['stopped', { state: 'excluded', exclusion: { kind: 'closed', reason: 'over' } }],
    ['stopped', { state: 'registered' }],
    ['stopped', { state: 'registered', asking: true }],
    ['background', { state: 'handed', background: true }],
    ['stopped', { state: 'handed', background: false, stop: 'stopped' }],
    ['unknown', { state: 'handed', background: false, stop: 'accepted' }],
    ['unknown', { state: 'handed', background: false, stop: 'refused' }],
    ['unknown', { state: 'handed', background: false, stop: 'unknown' }],
    ['unknown', { state: 'handed', background: false }],
  ])('says %s, and never that it runs, waits or is in line, for a position %j', (state, rest) => {
    expect(read(table(at(1, rest)))?.calls[0]?.['state']).toBe(state)
  })

  it.each([
    ['interrupted', 'stopped'],
    ['unknown', 'unknown'],
    ['no-response', 'unknown'],
    ['denied', 'denied'],
    ['unavailable', 'failed'],
    ['failed', 'failed'],
  ])(
    'goes by what the program was told of a call, as the summary does: %s is %s, in front or behind',
    (kind, state) => {
      const given = table(
        at(1, { state: 'handed', background: false }),
        at(2, { state: 'handed', background: true }),
      )
      const failures = new Map([1, 2].map(ordinal => [ordinal, failed(kind)]))
      expect(read(given, { ...asWritten, failures })?.calls.map(call => call['state'])).toEqual([
        state,
        state,
      ])
      expect(callsSummary(given, failures, 'stopped')).toContain(`0 completed, 2 ${kind}`)
    },
  )

  it('goes by the table where a call ended and the program was over before it heard, and so does the summary', () => {
    const given = table(at(1, ended('completed')), at(2, ended('interrupted')))
    const failures = new Map([1, 2].map(ordinal => [ordinal, failed('interrupted')]))
    const kept = read(given, { ...asWritten, failures })
    expect(kept?.calls.map(call => call['state'])).toEqual(['completed', 'stopped'])
    expect(callsSummary(given, failures, 'stopped')).toContain('1 completed, 1 interrupted')
  })

  it('lists the calls refused before they had a position, in their order, and counts them', () => {
    const refused = (kind: string, more: object = {}) => ({ ...failed(kind), ...more })
    const failures = new Map([
      [1, refused('invalid', { preview: 'a.txt' })],
      [3, refused('unsupported', { entry: 'Lookup' })],
      [4, refused('limit', { preview: 'sk-1' })],
    ])
    const previews = { holds: (preview: string) => preview !== 'sk-1' }
    const given = table(at(2, ended('completed')))
    expect(read(given, { failures, previews })).toEqual({
      calls: [
        { ordinal: 1, tool: 'Files', command: 'read', preview: 'a.txt', state: 'failed' },
        { ordinal: 2, tool: 'Files', command: 'read', preview: 'a.txt', state: 'completed' },
        { ordinal: 3, tool: 'Lookup', command: null, preview: '', state: 'failed' },
        { ordinal: 4, tool: 'Files', command: 'read', preview: null, state: 'failed' },
      ],
      more: 0,
    })
    const many = Array.from({ length: 400 }, (_, one): [number, AnsweredFailure] => [
      one + 1,
      refused('invalid', { preview: 'x'.repeat(120) }),
    ])
    const kept = read(table(), { ...asWritten, failures: new Map(many) })
    expect(kept?.calls.length).toBeGreaterThan(0)
    expect(kept?.more).toBe(400 - (kept?.calls.length ?? 0))
  })

  it.each([
    ['a text that stands in the program', "read({ path: 'notes/a.txt' })", 'notes/a.txt', true],
    ['a text put together from two', "read({ path: 'notes/' + name })", 'notes/a.txt', false],
    ['no text at all', 'read({})', '', true],
    ['a long line that stands in it whole', `run('${'x'.repeat(300)}')`, 'x'.repeat(300), true],
    [
      'a long line that only begins as the program says',
      `run('${'x'.repeat(200)}' + token)`,
      `${'x'.repeat(200)} hunter2`,
      false,
    ],
  ])('keeps the preview of %s only when the program spells it: %#', (_what, source, text, kept) => {
    const previews = new WrittenPreviews(source)
    previews.note(text)
    const { preview } = previewedLine(text)
    const given = table(at(1, ended('completed'), { preview }))
    expect(read(given, { ...asWritten, previews })?.calls[0]?.['preview']).toBe(
      kept ? preview : null,
    )
  })

  it.each([
    ['plain previews', 'x'.repeat(120), undefined],
    ['previews of the widest characters', '😀'.repeat(120), undefined],
    ['previews whose every character is written as an escape', '\u0001'.repeat(120), undefined],
    ['quotes and backslashes', '"\\'.repeat(60), undefined],
    ['sixteen media each', 'x'.repeat(120), Array.from({ length: 16 }, (_, one) => medium(one))],
  ])(
    'fits its bound for 200 calls with %s: the first ones, and how many are left',
    (_what, preview, media) => {
      const positions = Array.from({ length: 200 }, (_, index) =>
        at(index + 1, ended('completed', media === undefined ? {} : { media }), { preview }),
      )
      const kept = keptChildren(table(...positions), asWritten)
      const [block] = personBlocks(kept)
      expect(Buffer.byteLength(JSON.stringify(block))).toBeLessThanOrEqual(PERSON_TEXT_MAX_BYTES)
      const { calls, more } = JSON.parse(kept?.text ?? '') as Kept
      expect(calls.length).toBeGreaterThan(0)
      expect(calls.length + more).toBe(200)
      expect(calls.map(call => call['ordinal'])).toEqual(calls.map((_, index) => index + 1))
      // Nothing is left out while there is room for it.
      const next = JSON.stringify(JSON.stringify(calls[0])).length
      if (media === undefined && more > 0)
        expect(Buffer.byteLength(JSON.stringify(block))).toBeGreaterThan(
          PERSON_TEXT_MAX_BYTES - 256 - 4 * next,
        )
    },
  )

  it('keeps 200 calls whole when their previews are as long as paths and commands are', () => {
    const positions = Array.from({ length: 200 }, (_, index) =>
      at(index + 1, ended('completed'), { preview: `reports/2026/quarter-${String(index)}.md` }),
    )
    expect(read(table(...positions))).toMatchObject({ more: 0 })
  })
})
