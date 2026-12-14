import { describe, expect, it } from 'vitest'
import { judgeMessage, type Message } from '@omne-harness/message'
import {
  chooseRepresentations,
  modalityOfBlock,
  nativeRequirement,
  project,
  unmetBy,
  type NativeCapability,
  type RepresentationResult,
} from '@omne-harness/request-context-contract'
import { createScriptedRepresentationPolicy } from '@omne-harness/request-context-contract/testing'
import type { HistoryRow } from '../src/ports.js'
import { epoch, evidence, rowWith } from './fixtures.js'

type Chosen = Extract<RepresentationResult, { kind: 'chosen' }>

const visibility = { toHuman: true, toModel: true }
const refTo = (key: string, mediaType: string) => ({
  storage: 'local',
  key,
  mediaType,
  bytes: '11',
  digest: `sha256:${key}`,
})
const VIDEO = refTo('k-video', 'video/mp4')
const OTHER = refTo('k-other', 'video/mp4')
const WRITTEN = (ref: ReturnType<typeof refTo>) =>
  `{"storage":"${ref.storage}","key":"${ref.key}","mediaType":"${ref.mediaType}","bytes":"${ref.bytes}","digest":"${ref.digest}"}`
const words = (id: string, text = 'look') => ({ kind: 'text', id, visibility, text })
const clip = (id: string) => ({ kind: 'file', id, visibility, ref: VIDEO, transcript: null })
const frame = (id: string, at: number, of = VIDEO) => ({
  kind: 'image',
  id,
  visibility,
  ref: refTo(`k-${id}`, 'image/jpeg'),
  transcript: null,
  slice: { of, at: { start: at, end: at } },
})
const sound = (id: string, start: number, end: number) => ({
  kind: 'voice',
  id,
  visibility,
  ref: refTo(`k-${id}`, 'audio/wav'),
  transcript: null,
  slice: { of: VIDEO, at: { start, end } },
})
const result = (id: string, callId = 'c1') => ({ kind: 'tool_result', id, visibility, callId })
const call = (id: string, callId = 'c1') => ({
  kind: 'tool_call',
  id,
  visibility,
  callId,
  name: 'Files',
  arguments: { kind: 'null' },
})

const ID = 'msg_0123456789abcdefghjkmn'
function message(blocks: unknown[], n: number, role = 'user'): Message {
  const judged = judgeMessage({ id: `${ID}${String(n).padStart(3, '0')}`, role, blocks })
  if (!('ok' in judged)) throw new Error(`the fixture is no message: ${judged.rejected}`)
  return judged.ok
}

const TEXT: NativeCapability = { input: ['text'] }
const VISION: NativeCapability = { input: ['text', 'image'] }
const HEARING: NativeCapability = { input: ['text', 'voice'] }
const ALL: NativeCapability = { input: ['text', 'image', 'voice'] }

const policy = createScriptedRepresentationPolicy()
const choose = (capability: NativeCapability, messages: Message[], seen?: readonly string[]) =>
  chooseRepresentations({
    messages,
    capability,
    policy,
    ...(seen === undefined ? {} : { seen: seen as never }),
  })
function chosen(answer: RepresentationResult): Chosen {
  if (answer.kind !== 'chosen') throw new Error(`not chosen: ${JSON.stringify(answer)}`)
  return answer
}
const textsOf = (answer: Chosen, at = 0) =>
  (answer.messages[at]?.blocks ?? []).flatMap(block =>
    'kind' in block && block.kind === 'text' ? [block.text] : [],
  )
const cutChoices = (answer: Chosen) => answer.choices.filter(each => /^[fs]\d/u.test(each.block))
const kindsOf = (answer: Chosen, at = 0) =>
  (answer.messages[at]?.blocks ?? []).map(block => ('kind' in block ? block.kind : '?'))

describe('a video is read through frames, so it asks the model for images', () => {
  it('goes as itself to every model that takes images, with its reference after it', () => {
    for (const capability of [VISION, ALL]) {
      const answer = chosen(choose(capability, [message([words('b1'), clip('b2')], 0)]))
      expect(answer.choices[1]).toMatchObject({ block: 'b2', choice: 'original' })
      expect(textsOf(answer).at(-1)).toBe(`Content reference of the video above: ${WRITTEN(VIDEO)}`)
      expect(answer.modality?.modalities).toContain('image')
      expect(answer.modality?.modalities).not.toContain('video')
    }
  })

  it('stops a model that takes no images, by name', () => {
    const asked = message([words('b1'), clip('b2')], 0)
    for (const capability of [TEXT, HEARING])
      expect(choose(capability, [asked])).toEqual({
        kind: 'unavailable',
        reason: 'modality',
        message: asked.id,
        block: 'b2',
      })
  })

  it('makes images the native requirement of a history with a video, and no slice adds to it', () => {
    const history = [
      message([words('b1'), clip('b2')], 0),
      message([result('r'), words('h', '{}'), frame('f1', 1), sound('s1', 1, 2)], 1, 'tool'),
    ]
    const asked = nativeRequirement(history)
    expect(asked.modalities).toEqual(['image'])
    expect(asked.blocks).toEqual([
      { message: history[0]!.id, block: 'b2', needs: { modality: 'image' } },
    ])
    expect(unmetBy(asked, VISION)).toEqual([])
    expect(unmetBy(asked, HEARING).map(each => each.block)).toEqual(['b2'])
  })
})

describe('a media slice always has a representation (C5)', () => {
  const read = (n = 1) =>
    message(
      [
        result('r'),
        words('h', '{"frames":[1,1.5]}'),
        frame('f1', 1),
        frame('f2', 1.5),
        sound('s1', 1, 2),
      ],
      n,
      'tool',
    )

  it('goes as itself to a model that takes its modality, and as a note to one that does not', () => {
    const answer = chosen(choose(VISION, [read()]))
    expect(cutChoices(answer).map(each => [each.block, each.choice])).toEqual([
      ['f1', 'original'],
      ['f2', 'original'],
      ['s1', 'slice-note'],
    ])
    const note = textsOf(answer).at(-1) ?? ''
    expect(note).toContain(WRITTEN(VIDEO))
    expect(note).toMatch(/sound/u)
    expect(note).toMatch(/does not take/u)
    expect(note).toMatch(/read again/u)
  })

  it('is never what makes a model unavailable, whatever the model takes', () => {
    for (const capability of [TEXT, VISION, HEARING, ALL])
      expect(choose(capability, [read()]).kind).toBe('chosen')
    const answer = chosen(choose(TEXT, [read()]))
    expect(cutChoices(answer).every(each => each.choice === 'slice-note')).toBe(true)
  })

  it('writes one note for neighbouring slices of one source and one reason', () => {
    const answer = chosen(choose(TEXT, [read()]))
    expect(kindsOf(answer)).toEqual(['tool_result', 'text', 'text'])
    expect(textsOf(answer)[1]).toMatch(/2 frames and the sound/u)
    expect(textsOf(answer)[1]).toMatch(/from 1 s to 2 s/u)
  })

  it('writes separate notes for slices of different sources', () => {
    const mixed = message([result('r'), frame('f1', 1), frame('f2', 3, OTHER)], 1, 'tool')
    const answer = chosen(choose(TEXT, [mixed]))
    expect(textsOf(answer)).toHaveLength(2)
    expect(textsOf(answer)[0]).toContain(WRITTEN(VIDEO))
    expect(textsOf(answer)[1]).toContain(WRITTEN(OTHER))
  })

  it('becomes a note in a message the model has already answered after, even when the model takes it', () => {
    const it2 = read()
    const answer = chosen(choose(ALL, [it2], [it2.id]))
    expect(cutChoices(answer).every(each => each.choice === 'slice-note')).toBe(true)
    expect(textsOf(answer).at(-1)).toMatch(/read earlier/u)
    expect(cutChoices(chosen(choose(ALL, [it2]))).every(each => each.choice === 'original')).toBe(
      true,
    )
  })

  it.each([
    [
      'the one slice a model that takes images cannot take',
      VISION,
      read(),
      [],
      `[the sound of the video ${WRITTEN(VIDEO)} from 1 s to 2 s: this model does not take sound; it can be read again by a model that does.]`,
    ],
    [
      'the frames a model that hears cannot see',
      HEARING,
      read(),
      [],
      `[2 frames of the video ${WRITTEN(VIDEO)} from 1 s to 1.5 s: this model does not take images; they can be read again by a model that does.]`,
    ],
    [
      'every slice a text model takes in neither form',
      TEXT,
      read(),
      [],
      `[2 frames and the sound of the video ${WRITTEN(VIDEO)} from 1 s to 2 s: this model does not take images or sound; they can be read again by a model that does.]`,
    ],
    [
      'every slice of a message the model has answered after',
      ALL,
      read(),
      'seen',
      `[2 frames and the sound of the video ${WRITTEN(VIDEO)} from 1 s to 2 s were read earlier and are left out here; they can be read again.]`,
    ],
    [
      'one frame read earlier',
      ALL,
      message([result('r'), frame('f1', 1)], 1, 'tool'),
      'seen',
      `[1 frame of the video ${WRITTEN(VIDEO)} at 1 s was read earlier and is left out here; it can be read again.]`,
    ],
    [
      'two sounds',
      VISION,
      message([result('r'), sound('s1', 0, 1), sound('s2', 1, 2)], 1, 'tool'),
      [],
      `[2 sounds of the video ${WRITTEN(VIDEO)} from 0 s to 2 s: this model does not take sound; they can be read again by a model that does.]`,
    ],
  ] as const)(
    'says what it leaves out, of what, where, and how to have it again: %s',
    (_, capability, asked, seen, note) => {
      const answer = chosen(choose(capability, [asked], seen === 'seen' ? [asked.id] : []))
      expect(textsOf(answer).filter(text => text.startsWith('['))).toEqual([note])
    },
  )

  it('names a slice of a medium it has no word for as a part of a medium', () => {
    const SOURCE = refTo('k-bundle', 'application/octet-stream')
    const part = (id: string, at: number) => ({
      kind: 'file',
      id,
      visibility,
      ref: refTo(`k-${id}`, 'application/pdf'),
      transcript: null,
      slice: { of: SOURCE, at: { start: at, end: at } },
    })
    const one = chosen(choose(TEXT, [message([result('r'), part('p1', 0)], 1, 'tool')]))
    expect(textsOf(one)).toEqual([
      `[1 part of the medium ${WRITTEN(SOURCE)} at 0 s: this model does not take this content; it can be read again by a model that does.]`,
    ])
    const two = chosen(
      choose(TEXT, [message([result('r'), part('p1', 0), part('p2', 1)], 1, 'tool')]),
    )
    expect(textsOf(two)).toEqual([
      `[2 parts of the medium ${WRITTEN(SOURCE)} from 0 s to 1 s: this model does not take this content; they can be read again by a model that does.]`,
    ])
  })

  it('fetches the bytes of the slices that go as themselves, and of no slice that becomes a note', () => {
    const asked = read()
    const refOf = (id: string) => refTo(`k-${id}`, id.startsWith('f') ? 'image/jpeg' : 'audio/wav')
    expect(chosen(choose(VISION, [asked])).deferred).toEqual([refOf('f1'), refOf('f2')])
    expect(chosen(choose(HEARING, [asked])).deferred).toEqual([refOf('s1')])
    expect(chosen(choose(TEXT, [asked])).deferred).toEqual([])
    expect(chosen(choose(ALL, [asked], [asked.id])).deferred).toEqual([])
  })

  it('chooses a message the model has answered after anew for each model, as it does any other', () => {
    const picture = {
      kind: 'image',
      id: 'p',
      visibility,
      ref: refTo('k-p', 'image/png'),
      transcript: null,
    }
    const view = project([rowWith(0, message([words('b1'), picture, frame('f1', 1)], 0))], epoch)
    const [frozen] = view.messages.map(each => each.message)
    if (frozen === undefined) throw new Error('the view holds the message')
    expect(choose(VISION, [frozen], [frozen.id]).kind).toBe('chosen')
    expect(choose(TEXT, [frozen], [frozen.id]).kind).toBe('unavailable')
    expect(chosen(choose(VISION, [frozen])).choices.at(-1)?.choice).toBe('original')
    expect(chosen(choose(VISION, [frozen], [frozen.id])).choices.at(-1)?.choice).toBe('slice-note')
  })

  it('leaves a block that was not cut from anything to the three rows, seen or not', () => {
    const picture = {
      kind: 'image',
      id: 'p',
      visibility,
      ref: refTo('k-p', 'image/png'),
      transcript: null,
    }
    const plain = message([words('b1'), picture], 0)
    expect(chosen(choose(VISION, [plain], [plain.id])).choices[1]?.choice).toBe('original')
    expect(choose(TEXT, [plain], [plain.id]).kind).toBe('unavailable')
  })
})

describe('the messages the model has already answered after, as of the last compaction (CX-51)', () => {
  function compaction(index: number, from: HistoryRow, to: HistoryRow, retained: HistoryRow[]) {
    const judged = judgeMessage({
      role: 'compaction',
      id: `${ID}${String(index).padStart(3, '0')}`,
      blocks: [words('summary', 'what happened')],
      covers: { from: from.entry, to: to.entry },
      retained: retained.map(each => each.entry),
      derivation: evidence,
    })
    if (!('ok' in judged)) throw new Error(judged.rejected)
    return rowWith(index, judged.ok)
  }

  it('holds the retained messages that a reply follows inside the covered range, and no other', () => {
    const rows = [
      rowWith(0, message([words('a', 'what happens?')], 0)),
      rowWith(1, message([call('c', 'c1')], 1, 'assistant')),
      rowWith(2, message([result('r', 'c1'), frame('f1', 1)], 2, 'tool')),
      rowWith(3, message([words('d', 'a rally'), call('c2', 'c2')], 3, 'assistant')),
      rowWith(4, message([result('r2', 'c2'), frame('f2', 2)], 4, 'tool')),
    ]
    const compacted = [...rows, compaction(5, rows[0]!, rows[4]!, [rows[2]!, rows[3]!, rows[4]!])]
    const view = project(compacted, epoch)
    expect(view.seen).toEqual([rows[2]!.message.id])
    expect(project(rows, epoch).seen).toEqual([])
  })

  it('counts the reply that ends the covered range as one the messages before it were answered by', () => {
    const rows = [
      rowWith(0, message([words('a', 'what happens?')], 0)),
      rowWith(1, message([result('r', 'c1'), frame('f1', 1)], 1, 'tool')),
      rowWith(2, message([words('d', 'a rally')], 2, 'assistant')),
    ]
    const view = project([...rows, compaction(3, rows[0]!, rows[2]!, [rows[1]!, rows[2]!])], epoch)
    expect(view.seen).toEqual([rows[1]!.message.id])
  })
})

describe('the modality of a block', () => {
  it('is text for words and thinking, and the modality of its medium for anything else', () => {
    expect(modalityOfBlock(words('a') as never)).toBe('text')
    expect(modalityOfBlock({ kind: 'thinking', id: 't', visibility, text: 'hm' } as never)).toBe(
      'text',
    )
    expect(modalityOfBlock(clip('v') as never)).toBe('video')
    expect(modalityOfBlock(frame('f', 1) as never)).toBe('image')
    expect(modalityOfBlock(sound('s', 0, 1) as never)).toBe('voice')
  })
})

const SNAPSHOT = {
  outcome: 'converted',
  definition: { name: 'voice', revision: '1' },
  engine: { name: 'voice.transcribe', revision: '1' },
  text: null,
  others: [],
}
const GIVEN = [
  ['image', 'image/png'],
  ['voice', 'audio/wav'],
  ['file', 'video/mp4'],
] as const
/** A medium a tool gave back; with its adoption snapshot when it was made before the result went in. */
const returned = (id: string, [kind, mediaType]: (typeof GIVEN)[number], adopted: boolean) => ({
  kind,
  id,
  visibility,
  ref: refTo(`k-${id}`, mediaType),
  transcript: adopted ? 'heard' : null,
  ...(adopted ? { snapshot: SNAPSHOT } : {}),
})

describe('within one epoch a request starts with the one before it (CX-48)', () => {
  function generator(seed: number) {
    let a = seed >>> 0
    const next = () => {
      a = (a + 0x6d2b79f5) >>> 0
      let t = a
      t = Math.imul(t ^ (t >>> 15), t | 1)
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
    const below = (n: number) => Math.floor(next() * n)
    const pick = <T>(items: readonly T[]): T => items[below(items.length)] as T
    return { below, pick }
  }
  function messageAt(g: ReturnType<typeof generator>, n: number): Message {
    const id = (k: number) => `b${String(n)}-${String(k)}`
    const role = g.pick(['user', 'assistant', 'tool'] as const)
    if (role === 'assistant')
      return message([words(id(0), 'so'), call(id(1), `c${String(n)}`)], n, role)
    if (role === 'user')
      return message(g.below(3) === 0 ? [words(id(0)), clip(id(1))] : [words(id(0))], n, role)
    const cut = Array.from({ length: g.below(4) }, (_, k) =>
      g.below(3) === 0 ? sound(id(k + 2), k, k + 1) : frame(id(k + 2), k, g.pick([VIDEO, OTHER])),
    )
    const gave = g.below(2) === 0 ? [returned(id(9), g.pick(GIVEN), g.below(2) === 0)] : []
    return message([result(id(0), `c${String(n)}`), words(id(1), '{}'), ...cut, ...gave], n, role)
  }
  function historyOf(seed: number) {
    const g = generator(seed)
    const rows: HistoryRow[] = Array.from({ length: 2 + g.below(10) }, (_, n) =>
      rowWith(n, messageAt(g, n)),
    )
    if (g.below(2) === 0 && rows.length > 2) {
      const end = 1 + g.below(rows.length - 1)
      const retained = rows.slice(0, end + 1).filter(() => g.below(2) === 0)
      const judged = judgeMessage({
        role: 'compaction',
        id: `${ID}${String(rows.length).padStart(3, '0')}`,
        blocks: [words('summary', 'so far')],
        covers: { from: rows[0]!.entry, to: rows[end]!.entry },
        retained: retained.map(each => each.entry),
        derivation: evidence,
      })
      if (!('ok' in judged)) throw new Error(judged.rejected)
      rows.push(rowWith(rows.length, judged.ok))
    }
    return { rows, next: rowWith(rows.length, messageAt(g, rows.length)) }
  }
  const render = (rows: readonly HistoryRow[], capability: NativeCapability) => {
    const view = project(rows, epoch)
    return choose(
      capability,
      view.messages.map(each => each.message),
      view.seen,
    )
  }

  it('breaks when a snapshot is put on a result after it went in: snapshots are made before the commit (negative control)', () => {
    const given = (adopted: boolean) =>
      message([result('r', 'c1'), words('w', '{}'), returned('g', GIVEN[1], adopted)], 1, 'tool')
    const asked = message([words('a')], 0, 'user')
    const later = message([words('b')], 2, 'user')
    const before = render([rowWith(0, asked), rowWith(1, given(false))], TEXT)
    const after = render([rowWith(0, asked), rowWith(1, given(true)), rowWith(2, later)], TEXT)
    if (before.kind !== 'chosen' || after.kind !== 'chosen') throw new Error('not chosen')
    expect(after.messages.slice(0, before.messages.length)).not.toEqual(before.messages)
  })

  it('for any history of videos, frames and sounds, any model, and any compaction before', () => {
    let compared = 0
    for (let seed = 1; seed <= 200; seed++) {
      const { rows, next } = historyOf(seed)
      for (const capability of [TEXT, VISION, HEARING, ALL]) {
        const before = render(rows, capability)
        const after = render([...rows, next], capability)
        if (before.kind !== 'chosen' || after.kind !== 'chosen') continue
        expect(after.messages.slice(0, before.messages.length)).toEqual(before.messages)
        compared++
      }
    }
    expect(compared).toBeGreaterThan(300)
  })
})
