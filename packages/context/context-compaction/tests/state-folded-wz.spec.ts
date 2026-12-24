import { describe, expect, it } from 'vitest'
import {
  coverablePrefix,
  type CompactionRequest,
  type VisibleHistoryEntry,
} from '@omne-harness/agent-contract'
import {
  judgeCompaction,
  type CompactionContext,
  type CompactionMessage,
  type RecordEntryRef,
} from '@omne-harness/message'
import type { AssembledModelInput } from '@omne-harness/model-contract'
import { DEFAULT_COMPACTION_CONFIGURATION } from '../src/default-configuration.ts'
import { assembledFor, inputTokens, measureDefaultInput } from '../src/default-measurement.ts'
import { foldEntriesOf } from '../src/folded-entries.ts'
import { encodeFoldedState } from '../src/folded-encoder.ts'
import { estimateTokens } from '../src/folded-text.ts'
import {
  access,
  assistantMessage,
  compactionEntryMessage,
  createMeter,
  entry,
  makeInput,
  ok,
  pairingsOf,
  refOf,
  reminderMessage,
  runCompaction,
  toolMessage,
  userMessage,
  type Entry,
} from './folded-fixture.ts'
import { inputOf } from './frozen-inputs.ts'

type ChainState = {
  origin: RecordEntryRef | null
  archive: string
  window: Entry[]
  previous: RecordEntryRef | null
  sequence: number
  callOwners: Map<string, RecordEntryRef>
  round: number
  users: string[]
}

function textOf(message: CompactionMessage): string {
  return message.blocks.map(block => (block.kind === 'text' ? block.text : '')).join('\n')
}

function contextOf(request: CompactionRequest): CompactionContext {
  const history = inputOf(request).history
  const byRef = new Map(history.entries.map(item => [item.ref, item.message] as const))
  const ordered = history.logOrder.map(ref => ({ ref, message: byRef.get(ref) ?? null }))
  const covered = coverablePrefix(history).length
  return {
    origin: history.origin,
    base: history.base,
    covered: ordered.slice(0, covered),
    after: ordered.slice(covered),
    open: [...history.protected, ...history.barriers],
  }
}

function retainedText(request: CompactionRequest, message: CompactionMessage): string {
  return message.retained
    .flatMap(
      ref => inputOf(request).history.entries.find(item => item.ref === ref)?.represented ?? [],
    )
    .flatMap(item =>
      item.blocks
        .filter(block => block.kind === 'text')
        .map(block => (block.kind === 'text' ? block.text : '')),
    )
    .join('\n')
}

function newChain(archive: string): ChainState {
  return {
    origin: null,
    archive,
    window: [],
    previous: null,
    sequence: 0,
    callOwners: new Map(),
    round: 0,
    users: [],
  }
}

function append(state: ChainState, make: (seq: number) => Entry): Entry {
  const item = make(state.sequence)
  state.sequence += 1
  state.window.push(item)
  if (state.origin === null) state.origin = item.ref
  if (item.message.role === 'assistant') {
    for (const block of item.message.blocks)
      if (block.kind === 'tool_call' && !state.callOwners.has(block.callId))
        state.callOwners.set(block.callId, item.ref)
  }
  if (item.message.role === 'user') {
    const text = item.message.blocks
      .map(block => (block.kind === 'text' ? block.text : ''))
      .join('')
    state.users.push(text)
  }
  return item
}

async function compactRound(
  state: ChainState,
  options: {
    window: number
    canHandoff?: boolean
    inflation?: number
    protect?: readonly string[]
    barrier?: readonly string[]
  },
): Promise<{
  request: CompactionRequest
  outcome: Awaited<ReturnType<typeof runCompaction>>
  lastAssembled: Pick<AssembledModelInput, 'system' | 'tools' | 'messages'> | null
}> {
  const origin = state.origin
  if (origin === null) throw new Error('empty chain')
  const pairings = pairingsOf(state.window, state.callOwners)
  const base =
    state.previous === null
      ? ({ kind: 'initial', pairings } as const)
      : ({ kind: 'previous', record: state.previous, pairings } as const)
  const { request } = makeInput({
    entries: state.window,
    origin,
    archive: state.archive,
    canHandoff: options.canHandoff ?? false,
    base,
    window: options.window,
    goalLimit: Math.floor(options.window * 0.15),
    ...(options.protect === undefined
      ? {}
      : { protected: options.protect.map(value => refOf(value)) }),
    ...(options.barrier === undefined
      ? {}
      : { barriers: options.barrier.map(value => refOf(value)) }),
  })
  let lastAssembled: Pick<AssembledModelInput, 'system' | 'tools' | 'messages'> | null = null
  const result = await runCompaction(request, {
    inflation: options.inflation ?? 1.17,
    onMeasure: assembled => {
      lastAssembled = assembled
    },
  })
  return { request, outcome: result, lastAssembled }
}

function acceptRound(state: ChainState, message: CompactionMessage): void {
  const retained = message.retained.map(ref => {
    const found = state.window.find(item => item.ref === ref)
    if (found === undefined) throw new Error(`retained ref missing from window: ${ref}`)
    return found
  })
  const compactionRef = refOf(`r_${state.archive}_cmp_${state.round}x`)
  state.sequence += 1
  const messageEntry = entry(compactionRef, state.sequence, message)
  state.window = [...retained, messageEntry]
  state.previous = compactionRef
  state.round += 1
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

function spineReceiptTokens(text: string): number {
  const start = text.indexOf('## Folded Chronological Milestone Reasoning')
  const end = text.indexOf('## Whole-Timeline Stratified BM25 Episode Map')
  if (start < 0) return 0
  const section = text.slice(start, end < 0 ? undefined : end)
  return section
    .split('\n')
    .filter(line => /^\[e\d+ ACT\]/u.test(line))
    .reduce((sum, line) => sum + estimateTokens(line) + 1, 0)
}

async function finalTokens(
  request: CompactionRequest,
  message: CompactionMessage,
  inflation = 1.17,
): Promise<number> {
  const byRef = new Map(
    inputOf(request).history.entries.map(item => [item.ref, item.represented] as const),
  )
  const end = inputOf(request).history.logOrder.indexOf(message.covers.to) + 1
  const messages = [
    ...message.retained.flatMap(ref => byRef.get(ref) ?? []),
    message,
    ...inputOf(request)
      .history.logOrder.slice(end)
      .flatMap(ref => byRef.get(ref) ?? []),
  ]
  const meter = createMeter(inputOf(request), { inflation })
  const measured = await measureDefaultInput(
    meter.resources,
    access,
    inputOf(request),
    assembledFor(inputOf(request), messages, true),
    'unfinished',
  )
  return Number(inputTokens(ok(measured)))
}

function mapLines(text: string): { start: number; line: string }[] {
  return text.split('\n').flatMap(line => {
    const matched = /^- e(\d+)\.\.e(\d+) /u.exec(line)
    return matched === null ? [] : [{ start: Number(matched[1]), line }]
  })
}

describe('state-folded-wz encoding', () => {
  it('extracts unicode anchors across seven languages and keeps opaque log coordinates', () => {
    const terms = [
      'CryostatX',
      '超导量子干涉',
      'électromagnétisme',
      'квантовая',
      'الكهرومغناطيسية',
      'ひかりごけ',
      '전자기학',
    ]
    const entries: Entry[] = []
    terms.forEach((term, index) => {
      const suffix = String.fromCharCode(97 + index).repeat(4)
      entries.push(
        entry(
          `opaque_${suffix}`,
          index + 1,
          userMessage(`Please investigate ${term} in this phase.`),
        ),
        entry(
          `opaque_assist_${suffix}`,
          index + 100,
          assistantMessage(
            `Phase ${index}: analyzed ${term} with result=${index * 10 + 1} completed.`,
          ),
        ),
      )
    })
    const visible: VisibleHistoryEntry[] = entries.map(item => ({
      ref: item.ref,
      sequence: item.sequence,
      message: item.message,
      represented: [item.message],
    }))
    const { input } = makeInput({ entries, archive: 'ses_7lang', window: 100_000 })
    const summarized = foldEntriesOf(
      visible,
      entries.map(item => item.ref),
    )
    const text = encodeFoldedState({
      input,
      summarized,
      kind: 'compaction',
      genre: 'dialogue',
      configuration: DEFAULT_COMPACTION_CONFIGURATION,
      budgetTokens: 6000,
      meta: { epoch: 1, inv: 100, mut: 0, dup: 0 },
    })
    const map = text.slice(text.indexOf('## Whole-Timeline'))
    for (const term of terms) expect(map).toContain(term)
    expect(map).toContain('session="ses_7lang"')
    const lines = mapLines(map)
    expect(lines.length).toBeGreaterThan(1)
    const withAfter = lines.find(item => item.line.includes('after='))
    expect(withAfter).toBeDefined()
    if (withAfter !== undefined) {
      const matched = /after="([^"]+)"/u.exec(withAfter.line)
      expect(matched?.[1]).toBe(entries[0]?.ref)
    }
  })

  it('caps micro-receipts to the configured share of the budget for both compaction and baton', () => {
    const entries: Entry[] = []
    for (let index = 0; index < 60; index += 1) {
      const callId = `c-${index}`
      entries.push(
        entry(
          `rec_call_${index}x`,
          index * 10,
          assistantMessage('', [
            { callId, name: 'edit_file', arguments: { file_path: `/repo/f${index}.ts` } },
          ]),
        ),
        entry(
          `rec_res_${index}x`,
          index * 10 + 1,
          toolMessage(
            callId,
            `Exit code: ${index % 3}\nERR_${index} failed after ${index * 10} ms at /repo/f${index}.ts`,
          ),
        ),
      )
    }
    for (let index = 0; index < 80; index += 1)
      entries.push(
        entry(
          `rec_find_${index}x`,
          10_000 + index,
          assistantMessage(`Finding ${index}: decided to keep limit_${index}=on after the check.`),
        ),
      )
    const visible: VisibleHistoryEntry[] = entries.map(item => ({
      ref: item.ref,
      sequence: item.sequence,
      message: item.message,
      represented: [item.message],
    }))
    const { input } = makeInput({ entries, archive: 'ses_receipts', window: 100_000 })
    const summarized = foldEntriesOf(
      visible,
      entries.map(item => item.ref),
    )
    const budget = 2000
    const encode = (kind: 'compaction' | 'baton', entriesOf = summarized) =>
      encodeFoldedState({
        input,
        summarized: entriesOf,
        kind,
        genre: 'trajectory',
        configuration: DEFAULT_COMPACTION_CONFIGURATION,
        budgetTokens: budget,
        meta: { epoch: 1, inv: 100, mut: 0, dup: 0 },
      })
    const compacted = encode('compaction')
    const receipts = spineReceiptTokens(compacted)
    expect(receipts).toBeGreaterThan(0)
    expect(receipts).toBeLessThanOrEqual(0.14 * budget + 2)
    // With no findings to tell, the receipts take the room the findings leave.
    const bare = encode(
      'compaction',
      summarized.filter(item => !item.ref.startsWith('rec_find_')),
    )
    expect(spineReceiptTokens(bare)).toBeGreaterThan(receipts)
    const baton = encode('baton')
    expect(baton).toContain('[OMNE_CONTINUITY_BATON_V1]')
    expect(spineReceiptTokens(baton)).toBeLessThanOrEqual(0.14 * budget + 2)
  })

  it('fills all ten time deciles of the episode map', () => {
    const entries: Entry[] = []
    for (let index = 0; index < 400; index += 1) {
      entries.push(
        entry(
          `decile_user_${index}x`,
          index + 1,
          userMessage(
            `Decile phase ${index}: check Symbol${index} value=${index} on /repo/area_${index}/file_${index}.ts.`,
          ),
        ),
      )
    }
    const visible: VisibleHistoryEntry[] = entries.map(item => ({
      ref: item.ref,
      sequence: item.sequence,
      message: item.message,
      represented: [item.message],
    }))
    const { input } = makeInput({ entries, archive: 'ses_deciles', window: 1_000_000 })
    const summarized = foldEntriesOf(
      visible,
      entries.map(item => item.ref),
    )
    const text = encodeFoldedState({
      input,
      summarized,
      kind: 'compaction',
      genre: 'trajectory',
      configuration: DEFAULT_COMPACTION_CONFIGURATION,
      budgetTokens: 20000,
      meta: { epoch: 1, inv: 100, mut: 0, dup: 0 },
    })
    const lines = mapLines(text)
    expect(lines.length).toBeGreaterThanOrEqual(10)
    const maxStart = Math.max(...lines.map(item => item.start))
    const deciles = new Set(
      lines.map(item => Math.min(9, Math.floor((item.start / (maxStart + 1)) * 10))),
    )
    expect([...deciles].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  })
})

describe('state-folded-wz chained compactions', () => {
  it('keeps every user red line and bounded receipts across 23 compactions', async () => {
    const state = newChain('ses_chain')
    const windowTokens = 60_000
    for (let round = 0; round < 22; round += 1) {
      append(state, seq =>
        entry(
          `r_red_${round}x`,
          seq,
          userMessage(
            `红线-${round}: must keep constraint_${round} and value=${round * 17} unchanged.`,
          ),
        ),
      )
      for (let at = 0; at < 4; at += 1)
        append(state, seq =>
          entry(
            `r_asst_${round}_${at}x`,
            seq,
            assistantMessage(
              `Milestone ${round}-${at}: decided fix_${round}_${at} in /repo/src/mod_${round}_${at}.ts with tests passed ${(round + 1) * (at + 1)} items and measured latency ${round * 10 + at} ms.`,
            ),
          ),
        )
      const callId = `chain-call-${round}`
      append(state, seq =>
        entry(
          `r_call_${round}x`,
          seq,
          assistantMessage('', [
            { callId, name: 'edit_file', arguments: { file_path: `/repo/src/mod_${round}.ts` } },
          ]),
        ),
      )
      append(state, seq =>
        entry(
          `r_res_${round}x`,
          seq,
          toolMessage(
            callId,
            `Exit code: ${round % 2}\nERR_CHAIN_${round} failed after ${round} ms at /repo/src/mod_${round}.ts`,
          ),
        ),
      )
      const { request, outcome, lastAssembled } = await compactRound(state, {
        window: windowTokens,
        inflation: 1.17,
      })
      expect(outcome.failure).toBeNull()
      expect(outcome.outcome).toMatchObject({ kind: 'completed' })
      if (outcome.outcome?.kind !== 'completed') throw new Error('expected completed')
      const message = outcome.outcome.message
      expect('ok' in judgeCompaction(message, contextOf(request))).toBe(true)
      void lastAssembled
      expect(await finalTokens(request, message)).toBeLessThanOrEqual(
        Math.floor((windowTokens * 13.8) / 100),
      )
      acceptRound(state, message)
    }
    acceptRound(state, {
      ...((await (async () => {
        const { request, outcome } = await compactRound(state, {
          window: windowTokens,
          inflation: 1.17,
        })
        if (outcome.outcome?.kind !== 'completed') throw new Error('expected completed')
        const message = outcome.outcome.message
        expect('ok' in judgeCompaction(message, contextOf(request))).toBe(true)
        const text = textOf(message)
        const view = `${text}\n${retainedText(request, message)}`
        for (let round = 0; round < 22; round += 1)
          expect(view).toContain(`红线-${round}: must keep constraint_${round}`)
        const lines = mapLines(text)
        expect(lines.length).toBeGreaterThanOrEqual(10)
        const maxStart = Math.max(...lines.map(item => item.start))
        const deciles = new Set(
          lines.map(item => Math.min(9, Math.floor((item.start / (maxStart + 1)) * 10))),
        )
        expect(deciles.size).toBeGreaterThanOrEqual(8)
        const receipts = spineReceiptTokens(text)
        expect(receipts).toBeLessThanOrEqual(Math.ceil((windowTokens * 13.8) / 100) * 0.14 + 8)
        return message
      })()) as CompactionMessage),
    })
  })
})

describe('state-folded-wz randomized property', () => {
  it('holds for 210 distinct multi-epoch trajectories with opaque refs and 1.17x metering', async () => {
    const trajectories = 210
    const signatures = new Set<string>()
    let roundsRun = 0
    for (let index = 0; index < trajectories; index += 1) {
      const seed = Math.imul(index + 1, 0x9e3779b1) >>> 0
      const random = mulberry32(seed)
      const toolGenre = random() < 0.6
      const windowTokens = 60_000 + Math.floor(random() * 4) * 15_000
      const rounds = index < 24 ? 15 + (index % 6) : 1 + Math.floor(random() * 8)
      const state = newChain(`ses_t${index}`)
      const initialCount = 5 + Math.floor(random() * 4)
      signatures.add(`${toolGenre ? 'T' : 'D'}:${windowTokens}:${rounds}:${initialCount}:${seed}`)
      for (let at = 0; at < initialCount; at += 1) {
        const choice = random()
        if (at === 0 || choice < 0.32) {
          append(state, seq =>
            entry(
              `r_${index}_u_${at}x`,
              seq,
              userMessage(
                at === 0
                  ? `红线-${index}: never change Constraint${index} value=${index}.`
                  : `Redline ${index}-${at}: must prefer Option${index}_${at} only.`,
              ),
            ),
          )
        } else if (toolGenre && choice < 0.72) {
          const callId = `t${index}-c${at}`
          append(state, seq =>
            entry(
              `r_${index}_call_${at}x`,
              seq,
              assistantMessage(at % 3 === 0 ? `Decided fix ${index}-${at}.` : '', [
                {
                  callId,
                  name: 'edit_file',
                  arguments: { file_path: `/repo/p${index}/f${at}.ts` },
                },
              ]),
            ),
          )
          append(state, seq =>
            entry(
              `r_${index}_res_${at}x`,
              seq,
              toolMessage(
                callId,
                `Exit code: ${at % 2}\nERR_${index}_${at} failed after ${at * 11} ms at /repo/p${index}/f${at}.ts`,
              ),
            ),
          )
        } else {
          append(state, seq =>
            entry(
              `r_${index}_a_${at}x`,
              seq,
              assistantMessage(
                `Milestone ${index}-${at}: fixed case_${at} in /repo/p${index}/f${at}.ts with value=${at * 3} passed.`,
              ),
            ),
          )
        }
      }
      const contradiction = index % 5 === 0
      if (contradiction) {
        append(state, seq =>
          entry(
            `r_${index}_neverx`,
            seq,
            userMessage(`I have never used Tool${index} in this project.`),
          ),
        )
        append(state, seq =>
          entry(`r_${index}_usedx`, seq, userMessage(`I used Tool${index} last week in a spike.`)),
        )
      }
      for (let round = 0; round < rounds; round += 1) {
        roundsRun += 1
        const fresh = 1 + Math.floor(random() * 3)
        for (let at = 0; at < fresh; at += 1) {
          const roll = random()
          const tag = `${round}_${at}`
          if (roll < 0.28) {
            append(state, seq =>
              entry(
                `r_${index}_ru_${tag}x`,
                seq,
                userMessage(
                  `Round redline ${index}-${tag}: keep /repo/p${index}/f${at}.ts and limit=${at + round}.`,
                ),
              ),
            )
          } else if (toolGenre && roll < 0.62) {
            const callId = `r${index}-${tag}`
            append(state, seq =>
              entry(
                `r_${index}_rc_${tag}x`,
                seq,
                assistantMessage('', [
                  {
                    callId,
                    name: 'read_file',
                    arguments: { file_path: `/repo/p${index}/f${at}.ts` },
                  },
                ]),
              ),
            )
            append(state, seq =>
              entry(
                `r_${index}_rr_${tag}x`,
                seq,
                toolMessage(
                  callId,
                  `exit code: 0\nchecked ${at + 1} files in /repo/p${index}/f${at}.ts`,
                ),
              ),
            )
          } else if (roll < 0.75) {
            append(state, seq =>
              entry(
                `r_${index}_rm_${tag}x`,
                seq,
                reminderMessage(`Reminder ${index}-${tag}: context window usage=${at}%.`),
              ),
            )
          } else {
            append(state, seq =>
              entry(
                `r_${index}_ra_${tag}x`,
                seq,
                assistantMessage(
                  `Round milestone ${index}-${tag}: decided and fixed path_${at} in /repo/p${index}/f${at}.ts, tests passed ${round + at} items.`,
                ),
              ),
            )
          }
        }
        const { request, outcome, lastAssembled } = await compactRound(state, {
          window: windowTokens,
          inflation: 1.17,
        })
        expect(outcome.failure).toBeNull()
        expect(outcome.outcome).toMatchObject({ kind: 'completed' })
        if (outcome.outcome?.kind !== 'completed') throw new Error('expected completed')
        const message = outcome.outcome.message
        expect('ok' in judgeCompaction(message, contextOf(request))).toBe(true)
        void lastAssembled
        expect(await finalTokens(request, message)).toBeLessThanOrEqual(
          Math.floor((windowTokens * 13.8) / 100),
        )
        const view = `${textOf(message)}\n${retainedText(request, message)}`
        for (const redline of state.users) expect(view).toContain(redline)
        if (contradiction) {
          expect(view).toContain(`I have never used Tool${index} in this project.`)
          expect(view).toContain(`I used Tool${index} last week in a spike.`)
        }
        acceptRound(state, message)
      }
      expect(state.window.length).toBeGreaterThan(0)
    }
    console.log(`state-folded-wz distinct=${signatures.size} rounds=${roundsRun}`)
    expect(signatures.size).toBeGreaterThanOrEqual(200)
  }, 120_000)
})

describe('state-folded-wz adaptive handoff', () => {
  it('triggers handoff after accumulated epochs, carries state into the successor and blocks on guards', async () => {
    const state = newChain('ses_s0')
    let handoffRound = -1
    let batonText = ''
    for (let round = 0; round < 30; round += 1) {
      append(state, seq =>
        entry(
          `r_ho_user_${round}x`,
          seq,
          userMessage(
            `Deliverable ${round}: must keep contract_${round} and never drop item=${round}.`,
          ),
        ),
      )
      append(state, seq =>
        entry(
          `r_ho_asst_${round}x`,
          seq,
          assistantMessage(
            `Milestone ${round}: decided change_${round} in /repo/src/app_${round}.ts, tests passed ${round + 1} items.`,
          ),
        ),
      )
      const { request, outcome } = await compactRound(state, {
        window: 262_144,
        canHandoff: true,
        inflation: 1.17,
      })
      expect(outcome.failure).toBeNull()
      if (outcome.outcome?.kind === 'handoff-advised') {
        handoffRound = round
        batonText = outcome.outcome.baton.text
        expect(outcome.outcome.baton.archive).toBe('ses_s0')
        expect(batonText).toContain('[OMNE_CONTINUITY_BATON_V1]')
        expect(batonText).toContain('[OMNE_WZ_SPINE_V3]')
        expect(batonText).toContain('[OMNE_FOLD_META epoch=0')
        expect(batonText).toContain('contract_0')
        const message = userMessage(batonText)
        const meter = createMeter(inputOf(request), { inflation: 1.17 })
        const measured = await measureDefaultInput(
          meter.resources,
          access,
          inputOf(request),
          assembledFor(inputOf(request), [message], true),
          'unfinished',
        )
        expect(Number(inputTokens(ok(measured)))).toBeLessThanOrEqual(Math.floor(262_144 * 0.138))
        break
      }
      expect(outcome.outcome).toMatchObject({ kind: 'completed' })
      if (outcome.outcome?.kind !== 'completed') throw new Error('expected completed')
      expect('ok' in judgeCompaction(outcome.outcome.message, contextOf(request))).toBe(true)
      acceptRound(state, outcome.outcome.message)
    }
    expect(handoffRound).toBeGreaterThanOrEqual(8)
    expect(handoffRound).toBeLessThan(30)
    expect(batonText.length).toBeGreaterThan(0)

    const successor = newChain('ses_s1')
    append(successor, seq => entry('r_ses_s1_batonx', seq, reminderMessage(batonText)))
    append(successor, seq =>
      entry('r_ses_s1_userx', seq, userMessage('Continue in the successor session.')),
    )
    append(successor, seq =>
      entry(
        'r_ses_s1_asstx',
        seq,
        assistantMessage('Continued: tests passed 3 items in /repo/s1.ts.'),
      ),
    )
    for (let index = 0; index < 40; index += 1)
      append(successor, seq =>
        entry(
          `r_ses_s1_fill_${index}x`,
          seq,
          assistantMessage(
            `Successor filler ${index}: fixed s1_case_${index} in /repo/s1_${index}.ts with tests passed ${index + 1} items.`,
          ),
        ),
      )
    const next = await compactRound(successor, {
      window: 1_000_000,
      canHandoff: true,
      inflation: 1.17,
    })
    expect(next.outcome.outcome).toMatchObject({ kind: 'completed' })
    if (next.outcome.outcome?.kind !== 'completed') throw new Error('expected completed')
    const carried = textOf(next.outcome.outcome.message)
    expect(carried).toContain('contract_0')
    expect(carried).toContain('session="ses_s0"')
    expect(carried).toContain('session="ses_s1"')
    expect(carried).not.toContain('[OMNE_CONTINUITY_BATON_V1]')
  })

  it('suppresses handoff for every guard violation on the same accumulated history', async () => {
    for (const mode of ['protected', 'barrier', 'first'] as const) {
      const priorText = [
        '[OMNE_WZ_SPINE_V3]',
        '[OMNE_FOLD_META epoch=12 inv=90000 mut=1500 dup=2]',
        '## Chronological User-Turn Ledger (grouped by session; exact user statements in order)',
        '### session="ses_g"',
        'e1: keep guard_state intact.',
      ].join('\n')
      const origin = refOf('r_guard_originx')
      const entries =
        mode === 'first'
          ? [
              entry('r_guard_remx', 21, reminderMessage(priorText)),
              entry('r_guard_userx', 22, userMessage('Continue working.')),
              entry('r_guard_asstx', 23, assistantMessage('Tests passed 4 items.')),
            ]
          : [
              entry(
                'r_guard_cmpx',
                20,
                compactionEntryMessage(priorText, { from: origin, to: origin }),
              ),
              entry('r_guard_userx', 21, userMessage('Continue working.')),
              entry('r_guard_asstx', 22, assistantMessage('Tests passed 4 items.')),
            ]
      const base =
        mode === 'first'
          ? undefined
          : ({ kind: 'previous' as const, record: refOf('r_guard_cmpx'), pairings: [] } as const)
      const { request } = makeInput({
        entries,
        origin: mode === 'first' ? refOf('r_guard_remx') : origin,
        archive: 'ses_g',
        canHandoff: true,
        window: 200_000,
        ...(base === undefined ? {} : { base }),
        ...(mode === 'protected' ? { protected: [refOf('r_guard_userx')] } : {}),
        ...(mode === 'barrier' ? { barriers: [refOf('r_guard_userx')] } : {}),
      })
      const result = await runCompaction(request, { inflation: 1.17 })
      expect(result.outcome).toMatchObject({ kind: 'completed' })
    }
  })
})
