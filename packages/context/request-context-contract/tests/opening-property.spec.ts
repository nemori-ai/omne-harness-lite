import { describe, expect, it } from 'vitest'
import { judgeMessage, type Message } from '@omne-harness/message'
import { estimateLiveTokens } from '@omne-harness/model-contract'
import {
  openingTokens,
  openingTurns,
  project,
  type OpeningView,
} from '@omne-harness/request-context-contract'
import { createScriptedRepresentationPolicy } from '@omne-harness/request-context-contract/testing'
import { epoch, fixture, operationsFor, policiesFixture, rowWith, upper } from './fixtures.js'
import { request } from './opening-request.js'

const CASES = 64
const visibility = { toHuman: true, toModel: true }
const WORDS = ['rain', 'Oslo', 'ja', '雨が降る', 'ok', 'the person', 'naïve', '']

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

function limitsOf(seed: number) {
  const g = generator(seed * 7 + 1)
  return { historyMessages: String(1 + g.below(8)), historyTokens: String(5 + g.below(60)) }
}

async function derived(history: readonly Message[], seed: number) {
  const f = fixture()
  const rows = history.map((each, index) => rowWith(index, each))
  const ports = {
    ...f.ports,
    history: {
      ...f.ports.history,
      read: async () => ({ kind: 'page' as const, page: { rows, next: null } }),
    },
  }
  const input = {
    ...f.input,
    history: {
      ...f.input.history,
      upper: rows.length === 0 ? { kind: 'empty' as const } : upper(rows.length - 1),
    },
  }
  const policies = { ...policiesFixture(), representation: createScriptedRepresentationPolicy() }
  const result = await operationsFor(input, ports, policies).open(
    input.identity,
    request(limitsOf(seed)),
  )
  return { result: result as OpeningView, rows }
}

const READABLE = new Set(['user', 'assistant', 'system_reminder', 'compaction'])
const ROLE = { user: 'user', assistant: 'assistant', system_reminder: 'developer' } as const

describe('the opening of any history (CX-50)', () => {
  it('is words only, a suffix of the turns within the limits that one more turn would break, each from a model-readable message, the same twice', async () => {
    const seen = new Set<string>()
    const kinds = { whole: 0, cut: 0, empty: 0, placeholders: 0 }
    for (let seed = 1; seed <= CASES; seed++) {
      const history = historyOf(seed)
      const limits = limitsOf(seed)
      seen.add(JSON.stringify([history, limits]))
      const { result, rows } = await derived(history, seed)
      const again = await derived(history, seed)
      expect(again.result).toEqual(result)
      if (!('history' in result)) throw new Error(JSON.stringify(result))
      const view = project(rows, epoch)
      const all = openingTurns(view.messages, createScriptedRepresentationPolicy()).turns
      const kept = result.history
      expect(kept).toEqual(all.slice(all.length - kept.length))
      expect(result.coverage.history).toMatchObject({
        read: all.length,
        dropped: all.length - kept.length,
        delivered: kept.length,
      })
      const most = Number(limits.historyMessages)
      const budget = Number(limits.historyTokens)
      expect(kept.length).toBeLessThanOrEqual(most)
      expect(openingTokens(kept)).toBeLessThanOrEqual(budget)
      const next = all[all.length - kept.length - 1]
      if (next !== undefined)
        expect(
          kept.length + 1 > most || openingTokens(kept) + estimateLiveTokens(next.text) > budget,
        ).toBe(true)
      kinds[kept.length === all.length ? 'whole' : kept.length === 0 ? 'empty' : 'cut'] += 1
      kinds.placeholders += result.coverage.placeholders
      const readable = new Map(
        view.messages
          .filter(each => READABLE.has(each.message.role))
          .map(each => [each.entry, each.message.role]),
      )
      for (const turn of all) {
        expect(typeof turn.text === 'string' && turn.text !== '').toBe(true)
        const role = readable.get(turn.from) as keyof typeof ROLE | undefined
        expect(role === undefined ? null : ROLE[role]).toBe(turn.role)
      }
    }
    console.log(
      `opening property: ${String(seen.size)} distinct histories of ${String(CASES)}`,
      kinds,
    )
    expect(seen.size).toBeGreaterThan(CASES / 2)
    expect(kinds.whole > 0 && kinds.cut > 0 && kinds.empty > 0 && kinds.placeholders > 0).toBe(true)
  })
})
