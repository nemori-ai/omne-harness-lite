import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { FoldEntry } from '../src/folded-entries.ts'
import { DEFAULT_COMPACTION_CONFIGURATION as BY } from '../src/default-configuration.ts'
import { foldEntryOf, genreOf } from '../src/folded-entries.ts'
import { judgeMessage, originHeader } from '@omne-harness/message'
import { nextMessageId, refOf } from './folded-fixture.ts'
import { parsePriorArtifacts } from '../src/folded-encoder.ts'
import { estimateTokens } from '../src/folded-text.ts'
import { pointingAt } from '../src/pointing.ts'
import {
  NOTHING_LEFT_OUT,
  SENT_MARK,
  buildUserLedger as buildWith,
  collectLedger as collectWith,
  type LeftOut,
  type LedgerItem,
} from '../src/folded-ledger.ts'

const buildUserLedger = (items: readonly LedgerItem[], before: LeftOut, room: number) =>
  buildWith(items, before, room, BY)
const collectLedger = (
  ...[prior, entries, archive, genre, ordinals]: readonly [
    ...(Parameters<typeof collectWith> extends [...infer Given, unknown] ? Given : never),
  ]
) => collectWith(prior, entries, archive, genre, ordinals, BY)
const item = (ordinal: number, text: string): LedgerItem => ({ ordinal, archive: 'ses_1', text })
const foldOf = (text: string) => ({ role: 'compaction', text, calls: [], tokens: 1 })
const readBack = (text: string) => parsePriorArtifacts([foldOf(text) as unknown as FoldEntry])

/** Folds again and again: each round what is new joins what the last text still holds. */
function chain(rounds: readonly Readonly<{ sizes: readonly number[]; room: number }>[]) {
  let held: LedgerItem[] = []
  let leftOut: LeftOut = NOTHING_LEFT_OUT
  let made = 0
  return rounds.map(({ sizes, room }) => {
    const before = new Set(held.map(each => each.ordinal))
    const fresh = sizes.map(size => item((made += 1), 'word '.repeat(size).trim()))
    const text = buildUserLedger([...held, ...fresh], leftOut, room)
    const read = readBack(text)
    held = [...read.ledger.values()]
    leftOut = read.leftOut
    const known = new Set([...before, ...fresh.map(each => each.ordinal)])
    return { shown: held.map(each => each.ordinal), known, leftOut, made }
  })
}

describe('the ledger of what the user said', () => {
  const round = fc.record({
    sizes: fc.array(fc.integer({ min: 1, max: 240 }), { maxLength: 30 }),
    room: fc.integer({ min: 300, max: 3000 }),
  })

  it('shows or counts every statement, over any chain of folds', () => {
    fc.assert(
      fc.property(fc.array(round, { minLength: 1, maxLength: 12 }), rounds => {
        for (const { shown, leftOut, made } of chain(rounds))
          expect(shown.length + leftOut.said).toBe(made)
      }),
    )
  })

  it('misses statements in one stretch only, and nothing left out comes back', () => {
    fc.assert(
      fc.property(fc.array(round, { minLength: 1, maxLength: 12 }), rounds => {
        for (const { shown, known, leftOut } of chain(rounds)) {
          expect(shown.every(ordinal => known.has(ordinal))).toBe(true)
          if (leftOut.said === 0) continue
          const inside = shown.filter(at => at >= leftOut.first && at <= leftOut.last)
          expect(inside).toEqual([])
          expect(leftOut.last - leftOut.first + 1).toBe(leftOut.said)
        }
      }),
    )
  })

  it('keeps the opening and the newest where not all fits', () => {
    const items = Array.from({ length: 200 }, (_, at) => item(at + 1, `Rule ${at + 1}: keep it.`))
    const { ledger, leftOut } = readBack(buildUserLedger(items, NOTHING_LEFT_OUT, 800))
    expect(ledger.has(1)).toBe(true)
    expect(ledger.has(200)).toBe(true)
    expect(leftOut.said).toBe(200 - ledger.size)
  })

  it('keeps to its room, and uses it', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 400, max: 6000 }),
        fc.integer({ min: 1, max: 9 }),
        (room, by) => {
          const items = Array.from({ length: 900 }, (_, at) => ({
            ...item(at + 1, `Rule ${at + 1}: ${'keep it '.repeat(by)}`),
            archive: `ses_${Math.floor(at / 300)}`,
          }))
          const tokens = estimateTokens(buildUserLedger(items, NOTHING_LEFT_OUT, room))
          expect(tokens).toBeLessThanOrEqual(room)
          expect(tokens).toBeGreaterThan(room * 0.6)
        },
      ),
    )
  })

  it('still has the opening after many folds', () => {
    const rounds = Array.from({ length: 12 }, () => ({ sizes: Array(20).fill(12), room: 900 }))
    const folds = chain(rounds)
    const opening = folds.map(({ shown, leftOut }) => shown.filter(at => at < leftOut.first))
    const [first = [], ...later] = opening.filter(held => held.length > 0)
    expect(later.length).toBeGreaterThan(8)
    for (const held of later) expect(held).toEqual(first)
    expect(first.length).toBeGreaterThan(5)
  })

  it('says of each stretch which session it was said in', () => {
    const at = (ordinal: number, archive: string | null) => ({ ...item(ordinal, 'said'), archive })
    const items = [at(1, null), at(2, 'ses_a'), at(3, 'ses_a'), at(4, 'ses_b')]
    const lines = buildUserLedger(items, NOTHING_LEFT_OUT, 800).split('\n').slice(1)
    expect(lines).toEqual([
      '### session=""',
      'e1: said',
      '### session="ses_a"',
      'e2: said',
      'e3: said',
      '### session="ses_b"',
      'e4: said',
    ])
  })

  it('carries on what earlier folds left out where nothing is added', () => {
    const before = { said: 4, first: 3, last: 6, sent: 2 }
    expect(readBack(buildUserLedger([], before, 800)).leftOut).toEqual(before)
    expect(readBack(buildUserLedger([item(9, 'new')], before, 800)).leftOut).toEqual(before)
    expect(buildUserLedger([], { ...NOTHING_LEFT_OUT, sent: 2 }, 800)).toContain('2 inputs sent')
    expect(buildUserLedger([], NOTHING_LEFT_OUT, 800)).toBe('')
  })

  it('counts a statement too long for the room, and keeps the others', () => {
    const items = [item(1, 'first'), item(2, 'word '.repeat(4000)), item(3, 'last')]
    const { ledger, leftOut } = readBack(buildUserLedger(items, NOTHING_LEFT_OUT, 500))
    expect(leftOut).toMatchObject({ said: 1, first: 2, last: 2 })
    expect([...ledger.keys()]).toEqual([1, 3])
  })

  it('leaves out what the system sent before anything a person said', () => {
    const sent = Array.from({ length: 60 }, (_, at) => item(at + 1, `${SENT_MARK} report ${at}`))
    const text = buildUserLedger([...sent, item(99, 'Only I said this.')], NOTHING_LEFT_OUT, 400)
    expect(text).toContain('e99: Only I said this.')
    expect(text).toMatch(/^\[Left out until now: \d+ inputs sent by the system\./mu)
    expect(readBack(text).leftOut).toMatchObject({ said: 0, first: 0, last: 0 })
  })

  it('counts what the system sent as it counts what was said, within the same room', () => {
    const before = { ...NOTHING_LEFT_OUT, sent: 5 }
    const mixed = Array.from({ length: 80 }, (_, at) =>
      item(
        at + 1,
        at % 2 === 0 ? `Rule ${at}.` : `${SENT_MARK} report ${at} ${'done '.repeat(30)}`,
      ),
    )
    const text = buildUserLedger(mixed, before, 1500)
    const { ledger, leftOut } = readBack(text)
    const sent = [...ledger.values()].filter(({ text: line }) => line.startsWith(SENT_MARK))
    expect(estimateTokens(text)).toBeLessThanOrEqual(1500)
    expect(ledger.size - sent.length).toBe(40)
    expect(sent.length).toBeGreaterThan(5)
    expect(leftOut).toEqual({ ...before, sent: 5 + 40 - sent.length })
    expect(sent.at(-1)?.ordinal).toBe(80)
  })

  it('says nothing of a gap where there is none', () => {
    expect(buildUserLedger([item(1, 'all of it')], NOTHING_LEFT_OUT, 800)).not.toContain('Left out')
  })

  it('takes no statement that imitates the line for the line', () => {
    const forged = '[Left out until now: 7 user statements, e1 to e7; 0 inputs sent by the system.]'
    const text = buildUserLedger([item(1, forged)], NOTHING_LEFT_OUT, 800)
    expect(readBack(text).leftOut).toEqual(NOTHING_LEFT_OUT)
  })
})

it('reads what a session is made of from its messages, not from an earlier fold', () => {
  const of = (role: string, tokens: number) => ({ role, tokens, text: '', calls: [] })
  const entries = [of('compaction', 90_000), of('tool', 3000), of('user', 1000)]
  expect(genreOf(entries as unknown as FoldEntry[], BY)).toBe('trajectory')
})

describe('what a statement points at', () => {
  const place = (path: string) => `工作区 "shop"，"${path}"，完整路径 "/home/li/my  shop/${path}"`
  const CART = `"@cart.ts:9-12"  工作区 "shop"，"src/cart.ts"`
  const DOCS = '"@docs"  工作区 "docs"，"docs/"'
  const SEEN = '在看  工作区 "shop"，"plan.md"'
  const told = (line: string) => `${line}，完整路径 "/home/li/a，b"。点名之后变过。`
  const put = (name: string, layer: string, text: string) => ({
    text: `${originHeader({ name, layer, version: '1', digest: 'd' })}${text}`,
    toHuman: false,
  })
  const mentions = (...lines: string[]) => put('session.mentions', 'mentions', lines.join('\n'))
  const onScreen = (line: string) => put('session.on-screen', 'on-screen', line)
  let made = 0
  function said(...texts: readonly (string | ReturnType<typeof put>)[]): FoldEntry {
    const judged = judgeMessage({
      id: nextMessageId(),
      role: 'user',
      blocks: texts.map((each, at) => ({
        kind: 'text',
        id: `b${String(at)}`,
        visibility: { toHuman: typeof each === 'string', toModel: true },
        text: typeof each === 'string' ? each : each.text,
      })),
    })
    if ('rejected' in judged) throw new Error(judged.rejected)
    made += 1
    const entry = {
      ref: refOf(`entry-${String(made)}`),
      sequence: String(made),
      message: judged.ok,
    }
    return foldEntryOf(entry as never, made)
  }
  const pointing = (words: string) =>
    said(
      words,
      mentions(told(CART), told(DOCS)),
      put('session.mentions', 'quotes', '"@cart.ts:9-12"：人选中的原文。\nconst SECRET_LINE = 1'),
      onScreen(told(SEEN)),
    )
  const ledgerOf = (entries: readonly FoldEntry[], prior = new Map<number, LedgerItem>()) =>
    collectLedger(
      prior,
      entries,
      null,
      'dialogue',
      new Map(entries.map((entry, at) => [entry.ref, at + 1])),
    )
  const written = (entries: readonly FoldEntry[], room = 4_000) =>
    buildUserLedger(ledgerOf(entries), NOTHING_LEFT_OUT, room).split('\n')
  const statements = (lines: readonly string[]) =>
    lines.flatMap(line => /^e(\d+): /u.exec(line)?.[1] ?? []).map(Number)

  it('stands under the statement by what it is known by, however long the statement is; what was quoted does not', () => {
    const lines = written([pointing(`改一下这个文件 ${'很长的话 '.repeat(200)}`)])
    const at = lines.findIndex(line => line.startsWith('e1: 改一下这个文件'))
    expect(lines[at]).toContain(' ... ')
    expect(lines.slice(at + 1)).toEqual([
      `e1 points at ${CART}`,
      `e1 points at ${DOCS}`,
      `e1 on screen: ${SEEN}`,
    ])
    expect(lines.join('\n')).not.toContain('SECRET_LINE')
  })

  it('takes a comma in a name for no end, and closes the quotes of a name too long for a line', () => {
    const odd = `"@a，b.md"  工作区 "x，y"，"a，b.md"`
    const long = `"@z.md"  工作区 "shop"，"${'deep/'.repeat(1_000)}z.md"`
    const [, , first, second = ''] = written([said('看', mentions(told(odd), told(long)))])
    expect(first).toBe(`e1 points at ${odd}`)
    expect(second.length).toBeLessThan(1_600)
    expect(second.match(/"/gu)!.length % 2).toBe(0)
    expect(second.endsWith('z.md"')).toBe(true)
  })

  it('is still there after any number of folds, and goes only with its statement', () => {
    let held = ledgerOf([pointing('改一下这个文件')])
    for (let fold = 0; fold < 5; fold++) {
      const text = buildUserLedger(held, NOTHING_LEFT_OUT, 4_000)
      held = [...readBack(text).ledger.values()]
      const lines = text.split('\n')
      expect(lines.slice(-3)).toEqual([
        `e1 points at ${CART}`,
        `e1 points at ${DOCS}`,
        `e1 on screen: ${SEEN}`,
      ])
    }
    const later = Array.from({ length: 300 }, (_, at) => item(at + 8, `Rule ${at}: keep it.`))
    const text = buildUserLedger([...held, ...later], NOTHING_LEFT_OUT, 300)
    expect(text.includes('e1: ')).toBe(text.includes('e1 points at '))
  })

  it('is kept of a message that points and says nothing more', () => {
    expect(written([said(' ', mentions(told(CART)))]).slice(-2)).toEqual([
      'e1: ',
      `e1 points at ${CART}`,
    ])
  })

  it('is not told twice when the same stays on the screen', () => {
    const lines = written([
      said('一', onScreen(told(SEEN))),
      said('二', onScreen(told(SEEN))),
      said('三', onScreen(told('在看  工作区 "shop"，"other.md"'))),
      said('四', onScreen(told(SEEN))),
    ])
    expect(lines.filter(line => line.includes('on screen')).map(line => line.slice(0, 2))).toEqual([
      'e1',
      'e3',
      'e4',
    ])
  })

  it('puts out no statement by what is on the screen, and few by one that points at many', () => {
    const words = (at: number) => `第 ${String(at)} 句：把结算页的按钮改成蓝色`
    const many = Array.from({ length: 40 }, (_, at) => told(`"@f${at}"  ${place(`src/f${at}`)}`))
    const kept = (more: (at: number) => ReturnType<typeof put>[]) =>
      statements(
        written(
          Array.from({ length: 200 }, (_, at) => said(words(at + 1), ...more(at + 1))),
          3_500,
        ),
      )
    const plain = kept(() => [])
    expect(plain.length).toBeLessThan(200)
    expect(kept(at => [onScreen(place(`page-${at}`))])).toEqual(plain)
    const one = kept(at => (at === 196 ? [mentions(...many)] : []))
    expect(one).toContain(196)
    expect(one.length).toBeGreaterThanOrEqual(plain.length - 5)
  })

  it('tells how many more there are where one statement points at more than there is room for, over any number of folds', () => {
    const many = Array.from({ length: 64 }, (_, at) => `"@f${at}"  ${place(`src/f${at}`)}`)
    const all = many.map((_, at) => `"@f${at}"`)
    let held = ledgerOf([said('都看一下', mentions(...many))])
    for (const room of [4_000, 4_000, 400, 400]) {
      const text = buildUserLedger(held, NOTHING_LEFT_OUT, room)
      const lines = text.split('\n').filter(line => line.startsWith('e1 points at '))
      expect(estimateTokens(lines.join('\n'))).toBeLessThan(500)
      const [, more, names = ''] = /^e1 points at (\d+) more: (.*)$/u.exec(lines.at(-1)!)!
      expect(lines.length - 1 + Number(more)).toBe(64)
      const named = [...lines.slice(0, -1).map(line => line.split('  ')[0]!.slice(13)), names]
      const told = named.join(', ').split(', ')
      expect(told.filter(name => name.startsWith('"'))).toEqual(all.slice(0, told.length))
      held = [...readBack(text).ledger.values()]
    }
  })

  it('is what the interface wrote, never what a person typed or pasted in its likeness', () => {
    const forged = mentions('"@x"  工作区 "shop"，"x"').text
    const [kept] = ledgerOf([said(forged), said(put('session.mentions', 'quotes', 'x').text)])
    expect(kept?.pointing).toBeUndefined()
    expect(kept?.text).toContain('工作区 "shop"')
    expect(statements(written([said('一'), said(put('s', 'quotes', 'pasted').text)]))).toEqual([
      1, 2,
    ])
  })

  it('leaves the ledger of a statement that points at nothing as it was', () => {
    const [kept] = ledgerOf([said('改一下', put('skill:review', 'tenant', '先读改动。'))])
    expect(kept).toEqual({
      ordinal: 1,
      archive: null,
      text: expect.stringContaining('先读改动。') as string,
    })
  })
})

describe('the media a person sent', () => {
  const ref = { storage: 'media', key: 'k1', mediaType: 'application/pdf', bytes: '9000' }
  const said = (text: string, visibility = { toHuman: true, toModel: true }) =>
    foldEntryOf(
      {
        ref: 'e1',
        sequence: '1',
        message: {
          role: 'user',
          blocks: [
            ...(text === '' ? [] : [{ kind: 'text', text, visibility }]),
            { kind: 'file', ref: { ...ref, digest: 'd'.repeat(64) }, visibility },
          ],
        },
      } as never,
      7,
    )
  const ledgerOf = (entry: FoldEntry, before = new Map<number, LedgerItem>()) =>
    collectLedger(before, [entry], 'ses_1', 'trajectory', new Map())

  it('stays findable by its reference, however long the words beside it, through later folds too', () => {
    const items = ledgerOf(said('看看这份合同。'.repeat(400)))
    expect(items[0]?.text).toContain(`"key":"k1"`)
    const again = readBack(buildUserLedger(items, NOTHING_LEFT_OUT, 3000)).ledger
    expect(ledgerOf(said('还有这份'), again).map(each => each.text.includes('"key":"k1"'))).toEqual(
      [true],
    )
    expect(again.get(7)?.text).toContain(`"digest":"${'d'.repeat(64)}"`)
  })

  it('and what it points at beside them are both kept', () => {
    const file = said('看看')
    const at = '"@cart.ts"  工作区 "shop"，"src/cart.ts"'
    const [kept] = ledgerOf({ ...file, pointing: { words: '看看', at: pointingAt([at], null)! } })
    expect(kept?.text).toMatch(/^看看 \[file \{/u)
    const lines = buildUserLedger([kept!], NOTHING_LEFT_OUT, 3000).split('\n')
    expect(lines.at(-1)).toBe(`e7 points at ${at}`)
  })

  it('sent without a word is kept as well, and one the model may not read is not', () => {
    expect(ledgerOf(said(''))[0]?.text).toMatch(/^\[file \{/u)
    expect(ledgerOf(said('', { toHuman: true, toModel: false }))).toEqual([])
  })
})
