import { decodeModelOperationId, type LiveCommand } from '@omne-harness/model-contract'
import type { LiveFact } from '@omne-harness/model-contract/provider'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { commandOutbox } from '../src/live/outbox.ts'
import { piecesWithin } from '../src/live/pieces.ts'
import { LIVE_CLOSE } from '../src/live/wire.ts'

const chars = async (text: string) => [...text].length
const operation = (label: string) => {
  const decoded = decodeModelOperationId(`mop_${label}`)
  if (!('ok' in decoded)) throw new Error(label)
  return decoded.ok
}
const saying = (use: LiveCommand['use'], text: string): LiveCommand =>
  ({
    type: 'say',
    use,
    about: null,
    content: [{ kind: 'text', id: 'blk_1', visibility: { toHuman: true, toModel: true }, text }],
  }) as unknown as LiveCommand
const flush = () => new Promise(resolve => setTimeout(resolve, 2))

function world(most = 10, count = chars as (text: string) => Promise<number | null>) {
  const said: Record<string, unknown>[] = []
  const pushed: LiveFact[] = []
  const timers: (() => void)[] = []
  const outbox = commandOutbox({
    say: message => void said.push(message),
    push: fact => void pushed.push(fact),
    append: { most, count },
    timer: (_ms, fire) => {
      timers.push(fire)
      return () => {}
    },
  })
  const answer = (
    at: number,
    outcome: 'accepted' | { rejected: { code: null; message: string } },
  ) => outbox.heard({ kind: 'command', id: String(said[at]?.event_id) as never, outcome })
  return { outbox, said, pushed, timers, answer, texts: () => said.map(({ content }) => content) }
}
const WORDS = fc.string({
  unit: fc.constantFrom('a', ' ', '.', '。', '\n', '你', '😀', '{', '"'),
  maxLength: 200,
})

describe('a text cut within the tokens an append takes', () => {
  it('keeps every piece within the limit and every character but the blanks at the cuts, in order', async () => {
    await fc.assert(
      fc.asyncProperty(WORDS, fc.integer({ min: 4, max: 40 }), async (text, most) => {
        const pieces = await piecesWithin(text, most, chars)
        for (const piece of pieces) expect(await chars(piece)).toBeLessThanOrEqual(most)
        const bare = (each: string) => each.replaceAll(/\s/gu, '')
        expect(bare(pieces.join(''))).toBe(bare(text))
      }),
    )
  })

  it('holds the limit by bytes while nothing can be counted: a text is never more tokens than bytes', async () => {
    await fc.assert(
      fc.asyncProperty(WORDS, async text => {
        for (const piece of await piecesWithin(text, 8, async () => null))
          expect(Buffer.byteLength(piece)).toBeLessThanOrEqual(8)
      }),
    )
  })

  it('cuts at the end of a sentence when one ends near the middle', async () => {
    expect(await piecesWithin('One is done. Two is too.', 12, chars)).toEqual([
      'One is done.',
      'Two is too.',
    ])
    expect(await piecesWithin('v1.2.3 a_b.c d', 40, chars)).toEqual(['v1.2.3 a_b.c d'])
  })
})

describe('the way out of an open session', () => {
  it('says a long command as several appends, and answers it once when all of them are taken', async () => {
    const w = world(12)
    const id = operation('long')
    w.outbox.send(saying('speak', 'One is done. Two is too.'), id)
    await flush()
    expect(w.texts()).toEqual(['One is done.', 'Two is too.'])
    expect(w.answer(0, 'accepted')).toBeNull()
    expect(w.answer(1, 'accepted')).toEqual({ kind: 'command', id, outcome: 'accepted' })
  })

  it('answers a long command refused once, by the first of its appends refused', async () => {
    const w = world(4)
    const id = operation('long')
    w.outbox.send(saying('speak', 'aaaa bbbb cccc'), id)
    await flush()
    const no = { rejected: { code: null, message: 'no' } } as const
    const answers = w.said.map((_message, at) => w.answer(at, at === 0 ? 'accepted' : no))
    expect(w.said.length).toBeGreaterThan(2)
    expect(answers.filter(each => each !== null)).toEqual([{ kind: 'command', id, outcome: no }])
  })

  it('keeps the order commands were given in though a long one is counted first, and closes last', async () => {
    const w = world(12)
    w.outbox.send(saying('speak', 'One is done. Two is too.'), operation('a'))
    w.outbox.send(saying('speak', 'Three.'), operation('b'))
    w.outbox.last(LIVE_CLOSE)
    await flush()
    expect(w.texts()).toEqual(['One is done.', 'Two is too.', 'Three.', undefined])
    expect(w.said.at(-1)).toEqual(LIVE_CLOSE)
  })

  it('says one that fits in the same moment', () => {
    const w = world()
    w.outbox.send(saying('speak', 'Short.'), operation('a'))
    expect(w.texts()).toEqual(['Short.'])
  })

  it('holds a context while the person speaks until the model answers; speech goes out at once', () => {
    const w = world(40)
    const heard = (who: 'caller' | 'model') =>
      w.outbox.heard({
        kind: 'event',
        event: { t: 'transcript', who, startMs: 0, endMs: 1, text: 'x' },
      })
    heard('caller')
    w.outbox.send(saying('context', 'a note'), operation('a'))
    w.outbox.send(saying('speak', 'a result'), operation('b'))
    expect(w.texts()).toEqual(['a result'])
    heard('model')
    expect(w.texts()).toEqual(['a result', 'a note'])
  })

  it('refuses what is not text, and says nothing once it has ended', async () => {
    const w = world(4)
    const picture = {
      ...saying('speak', ''),
      content: [{ kind: 'image' }],
    } as unknown as LiveCommand
    w.outbox.send(picture, operation('a'))
    expect(w.pushed).toMatchObject([{ outcome: { rejected: { message: 'content-not-text' } } }])
    w.outbox.send(saying('speak', 'aaaa bbbb cccc'), operation('b'))
    w.outbox.end()
    await flush()
    expect(w.said).toEqual([])
  })
})
