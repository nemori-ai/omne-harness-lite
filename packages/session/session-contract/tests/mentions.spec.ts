import type { Message } from '@omne-harness/message'
import { describe, expect, it, vi } from 'vitest'
import {
  MENTION_LIMITS,
  mentionProblem,
  settleMentions,
  type Mention,
  type MentionCheck,
} from '@omne-harness/session-contract'

const message = (text: string): Message =>
  ({
    id: 'm',
    role: 'user',
    blocks: [{ kind: 'text', id: 't', visibility: { toHuman: true, toModel: true }, text }],
  }) as unknown as Message
const pointed = (over: Partial<Mention> = {}): Mention => ({
  source: 'workspace',
  identity: 'a',
  version: 'v1',
  shown: '@cart.ts',
  by: 'person',
  at: { from: 2, to: 10 },
  isDrafted: false,
  ...over,
})
const seen = (over: Partial<Mention> = {}): Mention =>
  pointed({ shown: '结算流程.excalidraw', by: 'interface', at: null, identity: 'b', ...over })
const HERE: MentionCheck = { kind: 'here', version: 'v2', says: '工作区 shop，src/cart.ts。' }

describe('where a mention stands in the words', () => {
  const words = '改 @cart.ts 和 @cart.ts'
  it('stands where the words show it, one after the other', () => {
    expect(
      mentionProblem(message(words), [pointed(), pointed({ at: { from: 13, to: 21 } }), seen()]),
    ).toBeNull()
  })
  it.each([
    ['outside the words', pointed({ at: { from: 13, to: 40 } }), 'it stands outside the words'],
    ['before the words', pointed({ at: { from: -1, to: 7 } }), 'it stands outside the words'],
    ['between letters', pointed({ at: { from: 13.5, to: 21 } }), 'it stands outside the words'],
    [
      'where the words say something else',
      pointed({ at: { from: 12, to: 20 } }),
      'the words there are not what it shows',
    ],
    [
      'over the one before it',
      pointed({ at: { from: 2, to: 10 } }),
      'it overlaps the one before it, or stands before it',
    ],
    [
      'on lines that are none',
      pointed({ at: null, lines: { from: 0, to: 2 } }),
      'its lines are no range of lines',
    ],
    [
      'on lines the wrong way round',
      pointed({ at: null, lines: { from: 3, to: 2 } }),
      'its lines are no range of lines',
    ],
    [
      'in the words though the interface added it',
      seen({ at: { from: 13, to: 21 }, shown: '@cart.ts' }),
      'what the interface adds stands nowhere in the words',
    ],
  ])('is not taken %s', (_said, mention, reason) => {
    expect(mentionProblem(message(words), [pointed(), mention])).toEqual({ mention: 1, reason })
  })
  it('counts at most 64, and quotes at most 200 lines and 8000 characters', () => {
    const many = (count: number) => Array.from({ length: count }, () => pointed({ at: null }))
    expect(mentionProblem(message(''), many(64))).toBeNull()
    expect(mentionProblem(message(''), many(65))?.mention).toBe(64)
    const quoting = (text: string) =>
      mentionProblem(message(''), [pointed({ at: null, quote: { text, isDrafted: false } })])
    expect(quoting('字'.repeat(MENTION_LIMITS.quoteCharacters))).toBeNull()
    expect(quoting('字'.repeat(MENTION_LIMITS.quoteCharacters + 1))).not.toBeNull()
    expect(quoting('\n'.repeat(MENTION_LIMITS.quoteLines - 1))).toBeNull()
    expect(quoting('\n'.repeat(MENTION_LIMITS.quoteLines))).not.toBeNull()
  })
})

describe('what becomes of the words, by what each mention is found to be', () => {
  const UNREAD: MentionCheck = { kind: 'unavailable', diagnostic: 'late' }
  it.each<readonly [MentionCheck, string]>([
    [{ kind: 'gone' }, 'gone'],
    [{ kind: 'no-source' }, 'no-source'],
    [UNREAD, 'unavailable'],
  ])(
    '%o: the words are not taken when a person pointed, and go without it when the interface did',
    async (found, why) => {
      const check = async (each: Mention) => (each.identity === 'x' ? found : HERE)
      expect(await settleMentions([seen(), pointed({ identity: 'x' })], check)).toEqual({
        kind: 'refused',
        mention: 1,
        why,
      })
      const settled = await settleMentions([pointed(), seen({ identity: 'x' })], check)
      if (settled.kind !== 'settled') throw new Error(settled.kind)
      expect(settled.held.map(({ identity }) => identity)).toEqual(['a'])
      expect(settled.appended.map(({ text }) => text).join()).not.toContain('在看')
    },
  )

  it('a check that throws is one that could not be made', async () => {
    const check = async () => Promise.reject(new Error('down'))
    expect(await settleMentions([seen()], check)).toEqual({
      kind: 'settled',
      held: [],
      appended: [],
    })
    expect(await settleMentions([pointed()], check)).toMatchObject({ why: 'unavailable' })
  })

  it('where it went is told with it', async () => {
    const check = async (): Promise<MentionCheck> => ({ kind: 'gone', movedTo: 'src/basket.ts' })
    expect(await settleMentions([pointed()], check)).toMatchObject({ movedTo: 'src/basket.ts' })
  })

  it('writes a line for each, says what is not saved, and quotes in blocks of their own', async () => {
    const settled = await settleMentions(
      [
        pointed({ isDrafted: true, quote: { text: 'const a = 1', isDrafted: true } }),
        seen({ isDrafted: true }),
      ],
      async () => HERE,
    )
    if (settled.kind !== 'settled') throw new Error(settled.kind)
    expect(settled.appended.map(({ text }) => text)).toEqual([
      '@cart.ts  工作区 shop，src/cart.ts。人有没存的改动，读到的是存着的那一版。\n在看  工作区 shop，src/cart.ts。人有没存的改动，读到的是存着的那一版。',
      '@cart.ts：人选中的原文，是选中那一刻的样子，里面有没存的字，磁盘上还没有。\nconst a = 1',
    ])
    expect(settled.held[0]).toEqual({
      source: 'workspace',
      identity: 'a',
      version: 'v2',
      shown: '@cart.ts',
      by: 'person',
      at: { from: 2, to: 10 },
    })
    expect(new Set(settled.appended.map(({ origin }) => origin.layer))).toEqual(
      new Set(['mentions']),
    )
  })

  it('what a person pointed at is not told a second time as what they look at, nor asked again', async () => {
    const check = vi.fn(async () => HERE)
    const settled = await settleMentions([seen({ identity: 'a' }), pointed()], check)
    expect(check).toHaveBeenCalledOnce()
    expect(settled).toMatchObject({ held: [{ by: 'person' }] })
  })
})
