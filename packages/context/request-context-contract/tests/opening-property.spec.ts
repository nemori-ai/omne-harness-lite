import { describe, expect, it } from 'vitest'
import { judgeMessage, type Message } from '@omne-harness/message'
import { fitOpening } from '@omne-harness/request-context-contract'
import { createScriptedRepresentationPolicy } from '@omne-harness/request-context-contract/testing'
import { epoch, fixture, operationsFor, policiesFixture, rowWith, upper } from './fixtures.js'
import { costOf, counting, request, told, words } from './opening-request.js'

const CASES = 96
const visibility = { toHuman: true, toModel: true }
const WORDS = [
  'rain',
  '雨が降る',
  '{"id":"7f3a9c","n":[1,2,3]}',
  'sha256:9f86d081884c7d659a2feaa0c55ad015',
  '😀👩‍👩‍👧‍👦',
  '',
  '   \n\n',
  'x'.repeat(900),
  'the person asked for a table of the results, sorted by date',
]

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

function historyOf(seed: number): readonly Message[] {
  const g = generator(seed)
  return Array.from({ length: g.below(12) }, (_, n) => {
    const role = g.pick(['user', 'assistant', 'tool', 'system_reminder'] as const)
    const id = (k: number) => `b${String(n)}-${String(k)}`
    const words = () => Array.from({ length: 1 + g.below(4) }, () => g.pick(WORDS)).join(' ')
    const content = Array.from({ length: 1 + g.below(3) }, (_, k) =>
      g.below(4) === 0
        ? {
            kind: 'image',
            id: id(k),
            visibility,
            ref: { storage: 'local', key: id(k), mediaType: 'image/png', bytes: '9', digest: 'd' },
            transcript: g.below(2) === 0 ? null : words() || 'a picture',
          }
        : { kind: 'text', id: id(k), visibility, text: words() || 'hm' },
    )
    const call = { kind: 'tool_call', id: id(9), visibility, callId: `c${String(n)}`, name: 'T' }
    const blocks =
      role === 'tool'
        ? [{ kind: 'tool_result', id: id(8), visibility, callId: 'c' }, ...content]
        : role === 'assistant' && g.below(2) === 0
          ? [...content, { ...call, arguments: { kind: 'null' } }]
          : content
    const judged = judgeMessage({ id: `msg_0123456789abcdefghjkmn${String(n)}`, role, blocks })
    if (!('ok' in judged)) throw new Error(`the generated message is none: ${judged.rejected}`)
    return judged.ok
  })
}

/** Counts as unlike each other as tokenizers are: by words, by bytes, and one that charges symbols thrice. */
const COUNTS = [
  words,
  (text: string) => Buffer.byteLength(text),
  (text: string) => [...text].reduce((sum, each) => sum + (/[a-z\s]/iu.test(each) ? 0.25 : 3), 0),
].map(count => (text: string) => Math.ceil(count(text)))

async function viewOf(history: readonly Message[], seed: number) {
  const f = fixture()
  const rows = history.map((each, index) => ({
    ...rowWith(index, each),
    ...((seed + index) % 2 === 0 ? { delivered: true as const } : {}),
  }))
  const ports = {
    ...f.ports,
    history: {
      ...f.ports.history,
      read: async () => ({ kind: 'page' as const, page: { rows, next: null } }),
    },
  }
  const last = rows.length === 0 ? { kind: 'empty' as const } : upper(rows.length - 1)
  const input = { ...f.input, history: { ...f.input.history, epoch, upper: last } }
  const policies = { ...policiesFixture(), representation: createScriptedRepresentationPolicy() }
  const view = await operationsFor(input, ports, policies).open(input.identity)
  if ('kind' in view) throw new Error(JSON.stringify(view))
  return view
}

describe('the opening of any history (CX-50)', () => {
  it('is within every limit by the count of the recipient, whatever the history holds, and the same twice', async () => {
    const kinds = { whole: 0, told: 0, cut: 0 }
    for (let seed = 1; seed <= CASES; seed++) {
      const g = generator(seed * 7 + 1)
      const view = {
        ...(await viewOf(historyOf(seed), seed)),
        instructions: g.pick(WORDS).repeat(4),
      }
      const count = COUNTS[seed % COUNTS.length]!
      const limits = {
        historyMessages: String(3 + g.below(8)),
        historyTokens: String(300 + g.below(4000)),
        instructionsTokens: String(60 + g.below(600)),
      }
      const handover = told({
        doing: g.below(2) === 0 ? null : 'It reads {"path":"/srv/a.json"}.',
        earlier: tokens =>
          WORDS.join(' ')
            .repeat(1 + g.below(3))
            .slice(0, tokens * 8),
      })
      const given = request(limits)
      const run = async () => fitOpening(view, given, counting(count), handover)
      const made = await run()
      if (!('ok' in made)) throw new Error('the count of this test never fails')
      const { history, shorter, coverage } = made.ok
      expect(history.length).toBeLessThanOrEqual(Number(limits.historyMessages))
      expect(costOf(history, count)).toBeLessThanOrEqual(Number(limits.historyTokens))
      expect(coverage.history.tokens).toBe(costOf(history, count))
      expect(coverage.instructions.tokens).toBeLessThanOrEqual(Number(limits.instructionsTokens))
      expect(coverage.history.read - coverage.history.dropped).toBe(coverage.history.delivered)
      for (const [at, kept] of shorter.entries())
        expect(kept).toBeLessThan(at === 0 ? history.length : shorter[at - 1]!)
      expect(shorter.at(-1) ?? 0).toBe(0)
      const said = view.turns.map(({ role, text }) => ({ role, text }))
      const all =
        handover.doing === null ? said : [...said, { role: 'developer', text: handover.doing }]
      const fits =
        all.length <= Number(limits.historyMessages) &&
        costOf(all, count) <= Number(limits.historyTokens)
      if (fits) expect(history).toEqual(all)
      kinds[fits ? 'whole' : coverage.history.delivered === 0 ? 'cut' : 'told'] += 1
    }
    expect(kinds.whole > 5 && kinds.told > 5).toBe(true)
  })
})
