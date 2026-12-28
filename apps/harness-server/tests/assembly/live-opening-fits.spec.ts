import { callHandover } from '@omne-harness/context-compaction'
import type { VisibleHistoryEntry } from '@omne-harness/agent-contract'
import { judgeMessage, type Message, type RecordEntryRef } from '@omne-harness/message'
import { countTexts } from '@omne-harness/model-contract/provider'
import { OPENAI_LIVE_RECORDS, openAiTokenizerResources } from '@omne-harness/pi-ai-openai'
import {
  fitOpening,
  openingTurns,
  type OpeningRequest,
  type OpeningView,
  type ProjectedMessage,
} from '@omne-harness/request-context-contract'
import { createScriptedRepresentationPolicy } from '@omne-harness/request-context-contract/testing'
import { createTiktokenExecutorSync } from '@omne-harness/tokenizer-tiktoken/cordis'
import { Tiktoken } from 'js-tiktoken/lite'
import o200k from 'js-tiktoken/ranks/o200k_base'
import { afterAll, describe, expect, it } from 'vitest'

const LIVE = OPENAI_LIVE_RECORDS[0]!.live
const HISTORY_TOKENS = Number(LIVE.limits.historyTokens.max)
/** The judge is the reference implementation, not the one the release counts with. */
const reference = new Tiktoken(o200k)
const upstream = (texts: readonly string[]): number =>
  texts.reduce((sum, text) => sum + reference.encode(text.toWellFormed(), [], []).length + 4, 0)

const made = createTiktokenExecutorSync({
  resources: [openAiTokenizerResources()],
  limits: {
    workers: 1,
    maxLeases: 4,
    maxQueuedJobs: 64,
    maxQueuedBytes: 8 << 20,
    maxInputBytes: 4 << 20,
    maxLeaseQueuedJobs: 64,
    maxCacheBytes: 1 << 20,
    maxCacheEntries: 1024,
    maxLeaseCacheBytes: 1 << 20,
    maxLeaseCacheEntries: 1024,
    maxPieceBytes: 1 << 20,
    jobTimeoutMs: 20_000,
    cancellationGraceMs: 100,
    maxWorkerOldSpaceMb: 256,
    maxReplacementsPerMinute: 4,
  },
})
if ('failure' in made) throw new Error(JSON.stringify(made.failure))
const executor = made.ok
afterAll(() => executor.close())

const measure = async (texts: readonly string[]) => {
  const counted = await countTexts(executor, LIVE.counting.tokenizer, texts)
  return 'ok' in counted
    ? { ok: { tokens: counted.ok, perMessage: Number(LIVE.counting.perMessage) } }
    : counted
}

let next = 0
const hex = (length: number) =>
  Array.from({ length }, (_, at) => ((next * 7919 + at * 104729) % 16).toString(16)).join('')
const KINDS: Readonly<Record<string, (at: number) => string>> = {
  'plain words': at =>
    `Please check item ${String(at)} on the list and tell me what you find. `.repeat(6),
  'dense JSON': at =>
    JSON.stringify({
      id: hex(24),
      at,
      values: [at, at * 3, { k: hex(8), 'x-y': [1.5, null, true] }],
    }).repeat(4),
  hashes: () => `sha256:${hex(64)} `.repeat(5),
  Chinese: at => `请把第${String(at)}项的结果整理成表格，按日期排序，缺的写明原因。`.repeat(6),
  emoji: () => '😀👩‍👩‍👧‍👦🇨🇳🏳️‍🌈'.repeat(20),
  code: at =>
    `const f${String(at)} = (a: number) => { return a?.b ?? [...c].map(x => x ** 2) }\n`.repeat(5),
  'broken surrogates': () => `cut \ud83d here \ude00 `.repeat(30),
}

function entry(
  role: string,
  blocks: readonly Readonly<Record<string, unknown>>[],
): VisibleHistoryEntry {
  next += 1
  const visibility = { toHuman: true, toModel: true }
  const judged = judgeMessage({
    id: `msg_0123456789abcdefghjkmn${String(next)}`,
    role,
    blocks: blocks.map((block, at) => ({
      id: `b${String(next)}-${String(at)}`,
      visibility,
      ...block,
    })),
  })
  if (!('ok' in judged)) throw new Error(JSON.stringify(judged))
  return {
    ref: `entry:${String(next)}` as RecordEntryRef,
    sequence: String(next),
    message: judged.ok,
    represented: [],
  }
}

function viewOf(history: readonly VisibleHistoryEntry[], instructions: string): OpeningView {
  const messages: readonly ProjectedMessage[] = history.map(({ ref, sequence, message }) => ({
    seq: Number(sequence) as never,
    entry: ref,
    prefixDigest: '',
    dropped: [],
    message: message as Exclude<Message, { role: 'assistant' }>,
  }))
  return {
    instructions,
    ...openingTurns(messages, createScriptedRepresentationPolicy()),
    messages,
    history: { epoch: 'e' as never, upper: { kind: 'empty' } },
    prompt: { sections: [], digest: '' },
  }
}

const REQUEST: OpeningRequest = {
  recipient: {
    route: 'openai/gpt-live-1.1',
    profile: { owner: 'tests', name: 'live', revision: '1', digest: 'd' },
    limits: {
      instructionsTokens: LIVE.limits.instructionsTokens.max,
      historyMessages: LIVE.limits.historyMessages.max,
      historyTokens: LIVE.limits.historyTokens.max,
      commandTokens: LIVE.limits.commandTokens.max,
    },
  },
  instructions: { own: 'Speak for the person.', joint: '\n\n' },
}

async function opened(history: readonly VisibleHistoryEntry[], instructions = 'You help.') {
  const fitted = await fitOpening(
    viewOf(history, instructions),
    REQUEST,
    measure,
    callHandover(history),
  )
  if (!('ok' in fitted)) throw new Error(JSON.stringify(fitted.failure))
  return fitted.ok
}
const picture = {
  kind: 'image',
  transcript: null,
  ref: {
    storage: 'media',
    key: hex(40),
    mediaType: 'image/png',
    bytes: '123456',
    digest: `sha256:${hex(64)}`,
  },
}

describe('the opening of a call, counted as the upstream counts (CX-50)', () => {
  it.each(Object.entries(KINDS))('is taken whatever the history holds: %s', async (_kind, say) => {
    for (const turns of [4, 40, 300]) {
      const history = Array.from({ length: turns }, (_, at) =>
        entry(at % 2 === 0 ? 'user' : 'assistant', [{ kind: 'text', text: say(at) }]),
      )
      const { history: given } = await opened(history)
      expect(upstream(given.map(turn => turn.text))).toBeLessThanOrEqual(HISTORY_TOKENS)
      expect(given.length).toBeLessThanOrEqual(128)
      expect(given.length).toBeGreaterThan(1)
    }
  })

  it('is taken with hundreds of pictures, none named by its reference', async () => {
    const history = Array.from({ length: 200 }, (_, at) =>
      entry('user', [picture, { kind: 'text', text: `picture ${String(at)}` }]),
    )
    const { history: given } = await opened(history)
    const all = given.map(turn => turn.text).join('\n')
    expect(upstream(given.map(turn => turn.text))).toBeLessThanOrEqual(HISTORY_TOKENS)
    expect(all).toContain('picture 199')
    expect(all).not.toMatch(/sha256:|"storage"/u)
  })

  it('is taken with one message of a million characters, showing its two ends', async () => {
    const history = [
      entry('user', [
        { kind: 'text', text: `begin ${KINDS['dense JSON']!(1).repeat(4000)} finish` },
      ]),
      entry('assistant', [{ kind: 'text', text: 'I read it.' }]),
    ]
    const { history: given } = await opened(history)
    expect(upstream(given.map(turn => turn.text))).toBeLessThanOrEqual(HISTORY_TOKENS)
    expect(given.some(({ text }) => text.startsWith('begin') && text.endsWith('finish'))).toBe(true)
  })

  it('uses most of what the upstream takes', async () => {
    const history = Array.from({ length: 300 }, (_, at) =>
      entry(at % 2 === 0 ? 'user' : 'assistant', [
        { kind: 'text', text: KINDS['plain words']!(at) },
      ]),
    )
    const { history: given } = await opened(history)
    expect(upstream(given.map(turn => turn.text))).toBeGreaterThan(HISTORY_TOKENS * 0.85)
  })

  it('cuts instructions of any kind within their own limit', async () => {
    const most = Number(LIVE.limits.instructionsTokens.max)
    const { instructions } = await opened([], KINDS['dense JSON']!(1).repeat(900))
    const told = `${instructions}\n\n${REQUEST.instructions.own}`
    expect(reference.encode(told, [], []).length).toBeLessThanOrEqual(most)
    expect(reference.encode(told, [], []).length).toBeGreaterThan(most * 0.8)
  })
})
