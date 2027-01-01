import { describe, expect, it } from 'vitest'
import {
  PERSON_TEXT_MAX_BYTES,
  personBlocks,
  type ProgramPosition,
  type ProgramTable,
} from '@omne-harness/tool-contract/provider'
import { keptChildren } from '../src/code-children.ts'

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
type Kept = Readonly<{ calls: readonly Record<string, unknown>[]; more: number }>
const read = (given: ProgramTable) => {
  const kept = keptChildren(given)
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
    expect(keptChildren(table())).toBeUndefined()
  })

  it('holds the tool, the command, the preview, how it ended and the media of each, and no argument, reference or reason', () => {
    const media = [medium(1)]
    const kept = keptChildren(
      table(
        at(1, ended('completed', { media })),
        at(2, ended('failed'), { name: 'Lookup', command: null, preview: undefined }),
      ),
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
      const kept = keptChildren(table(...positions))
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
