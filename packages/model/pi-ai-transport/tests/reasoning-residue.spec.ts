import fc from 'fast-check'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { describe, expect, it } from 'vitest'
import { reasoningTextCodec, type ReasoningDetail } from '../src/chat-completions/index.ts'
import { pairedTexts, residueText, residueTexts } from '../src/reasoning-residue.ts'
import { blockId, jsonTree } from './support/json-tree.ts'

const text = (value: string): JsonValue => ({ kind: 'string', value })
const anyText = fc.string({ unit: 'binary', maxLength: 24 })

describe('the texts a residue keeps', () => {
  it('give back every text of the native items as it came, whatever the paired thinking holds', () => {
    fc.assert(
      fc.property(
        fc.array(anyText, { maxLength: 4 }),
        fc.array(fc.tuple(fc.nat(), fc.nat(), fc.nat(), anyText), { maxLength: 8 }),
        (thinking, picks) => {
          const paired = thinking.map((value, at) => ({ id: blockId(`k${at}`), text: value }))
          const natives = picks.map(([pick, start, length, other]) => {
            const source = paired[pick % Math.max(1, paired.length)]?.text ?? ''
            const from = start % (source.length + 1)
            return pick % 3 === 0 ? other : source.slice(from, from + length)
          })
          const kept = residueTexts(paired)
          for (const native of natives) expect(residueText(kept(native), paired)).toBe(native)
        },
      ),
    )
  })

  it('place each text of a thinking split in order, so none is kept twice', () => {
    fc.assert(
      fc.property(
        fc.array(
          anyText.filter(piece => piece !== ''),
          { maxLength: 8 },
        ),
        pieces => {
          const paired = [{ id: blockId('k0'), text: pieces.join('') }]
          const kept = residueTexts(paired)
          for (const piece of pieces) {
            const place = kept(piece)
            expect(place.kind).toBe('object')
            expect(residueText(place, paired)).toBe(piece)
          }
        },
      ),
    )
  })

  it('keep a text no paired thinking holds as it came, and an empty text too', () => {
    const kept = residueTexts([{ id: blockId('k0'), text: 'thought' }])
    expect(kept('other')).toEqual(text('other'))
    expect(kept('')).toEqual(text(''))
    expect(kept('thought')).toEqual(jsonTree('{"block":"k0","start":0,"end":7}'))
  })

  it.each([
    ['a block it does not pair with', '{"block":"k9","start":0,"end":1}'],
    ['an end past its text', '{"block":"k0","start":0,"end":8}'],
    ['a start after its end', '{"block":"k0","start":2,"end":1}'],
    ['a count that is not one', '{"block":"k0","start":0.5,"end":1}'],
    ['members in another order', '{"start":0,"block":"k0","end":1}'],
    ['a member too many', '{"block":"k0","start":0,"end":1,"more":1}'],
    ['a value that is no text and no place', '1'],
  ])('name no text for %s', (_case, place) => {
    expect(residueText(jsonTree(place), [{ id: blockId('k0'), text: 'thought' }])).toBeNull()
  })

  it('places a text only in the paired thinking it reached or a later one, never an earlier one', () => {
    const paired = [
      { id: blockId('k0'), text: 'early' },
      { id: blockId('k1'), text: 'late' },
    ]
    const kept = residueTexts(paired)
    const placed = kept('late')
    expect(placed).not.toEqual(text('late'))
    expect(residueText(placed, paired)).toBe('late')
    expect(kept('early')).toEqual(text('early'))
  })

  it('reads back no text from a place it did not write', () => {
    const paired = [{ id: blockId('k0'), text: 'thinking' }]
    const number = (lexeme: string): JsonValue => ({ kind: 'number', lexeme })
    const object = (...entries: [string, JsonValue][]): JsonValue => ({
      kind: 'object',
      entries: entries.map(([key, value]) => ({ key, value })),
    })
    const id = text('k0')
    expect(
      residueText(object(['block', id], ['start', number('0')], ['end', number('5')]), paired),
    ).toBe('think')
    for (const wrong of [
      object(['block', id], ['start', number('0')]),
      object(['block', id], ['start', number('0')], ['end', number('5')], ['more', number('1')]),
      object(['start', number('0')], ['block', id], ['end', number('5')]),
      object(['block', number('0')], ['start', number('0')], ['end', number('5')]),
      object(['block', id], ['start', number('0')], ['end', number('1.5')]),
      object(['block', id], ['start', number('6')], ['end', number('5')]),
      object(['block', id], ['start', number('0')], ['end', number('9')]),
    ])
      expect(residueText(wrong, paired)).toBeNull()
  })

  it('pair only with thinking blocks, in the order of the pairs', () => {
    const blocks = [
      { kind: 'thinking', id: blockId('k1'), text: 'one' },
      { kind: 'text', id: blockId('t1'), text: 'shown' },
      { kind: 'thinking', id: blockId('k2'), text: 'two' },
    ]
    expect(pairedTexts([blockId('k2'), blockId('t1'), blockId('k1')], blocks)).toEqual([
      { id: 'k2', text: 'two' },
      { id: 'k1', text: 'one' },
    ])
  })
})

describe('the text reasoning codec', () => {
  const detail = (value: string, index: number): ReasoningDetail => ({
    type: 'reasoning.text',
    format: 'unknown',
    raw: {
      type: text('reasoning.text'),
      text: text(value),
      format: text('unknown'),
      index: { kind: 'number', lexeme: String(index) },
    },
  })
  const details = [detail('Let me ', 0), detail('think.', 0)]
  const paired = [{ id: blockId('b0'), text: 'Let me think.' }]
  const sealed = (thinking: typeof paired) => {
    const outcome = reasoningTextCodec.seal(details, thinking)
    if (!('ok' in outcome)) throw new Error('seal')
    return outcome.ok.map(({ payload }) => payload)
  }
  const replayed = (payloads: readonly JsonValue[], thinking: typeof paired) =>
    reasoningTextCodec.replay(
      payloads.map(payload => ({ payload, format: 'unknown', paired: thinking })),
      [],
      'continuable',
    )
  const native = details.map(item => ({ ...item.raw }))

  it('keeps each detail without its text, placed in the paired thinking', () => {
    expect(sealed(paired).map(payload => writeJsonText(payload))).toEqual([
      '{"format":"unknown","index":0,"text":{"block":"b0","start":0,"end":7},"type":"reasoning.text"}',
      '{"format":"unknown","index":0,"text":{"block":"b0","start":7,"end":13},"type":"reasoning.text"}',
    ])
    expect(replayed(sealed(paired), paired)).toEqual({ ok: { kind: 'details', details: native } })
  })

  it('keeps a detail whose text the thinking does not hold as it came', () => {
    const other = [{ id: blockId('b0'), text: 'Something else.' }]
    expect(writeJsonText(sealed(other)[0] ?? text(''))).toContain('"text":"Let me "')
    expect(replayed(sealed(other), other)).toEqual({ ok: { kind: 'details', details: native } })
  })

  it('gives other details back when the paired thinking is not the text it was sealed with', () => {
    const respaced = [{ id: blockId('b0'), text: 'Let  me think.' }]
    expect(replayed(sealed(paired), respaced)).not.toEqual({
      ok: { kind: 'details', details: native },
    })
  })

  it('refuses a residue placed in thinking the state does not pair with', () => {
    expect(replayed(sealed(paired), [])).toEqual({
      failure: { kind: 'invalid', field: 'reasoning_state', reason: 'payload-not-replayable' },
    })
  })
})
