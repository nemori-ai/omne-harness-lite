import { describe, expect, it } from 'vitest'
import { DEFAULT_COMPACTION_CONFIGURATION } from '../src/default-configuration.ts'
import {
  batonHeaderOf,
  encodeFoldedState,
  freshOrdinals,
  parsePriorArtifacts,
  syntaxCard,
  type FoldEncodeRequest,
} from '../src/folded-encoder.ts'
import { foldEntriesOf, type FoldEntry, type FoldRole } from '../src/folded-entries.ts'
import { scoreAssistantSignal } from '../src/folded-receipts.ts'
import { estimateTokens } from '../src/folded-text.ts'
import {
  assistantMessage,
  compactionEntryMessage,
  entry,
  makeInput,
  refOf,
  userMessage,
  type Entry,
} from './folded-fixture.ts'

function priorText(text: string): FoldEntry {
  return {
    ref: refOf('ref_prior_01'),
    index: 0,
    sequence: '1',
    role: 'compaction',
    text,
    calls: [],
    resultCallId: null,
    group: null,
    tokens: 10,
  }
}

function plain(
  refText: string,
  role: FoldRole,
  text: string,
  index: number,
  sequence = String(index + 1),
  tokens = 10,
): FoldEntry {
  return {
    ref: refOf(refText),
    index,
    sequence,
    role,
    text,
    calls: [],
    resultCallId: null,
    group: null,
    tokens,
  }
}

function summarizedFor(entries: readonly Entry[]) {
  const { input } = makeInput({ entries })
  return {
    input,
    summarized: foldEntriesOf(
      entries.map(item => ({
        ref: item.ref,
        sequence: item.sequence,
        message: item.message,
        represented: [item.message],
      })),
      entries.map(item => item.ref),
    ),
  }
}

describe('folded encoder helpers', () => {
  it('renders both syntax cards verbatim', () => {
    expect(syntaxCard(null)).toBe(
      [
        '[Session Log Access] Every omitted entry remains verbatim in the original log.',
        'Labels `e<number>` are chronological markers; later positions supersede earlier ones when a value or plan was revised.',
      ].join('\n'),
    )
    expect(syntaxCard('ses_a')).toBe(
      [
        '[Session Log Access — archive: "ses_a". Every omitted entry remains verbatim in the session log; call `Sessions` with these wrapped JSON shapes:]',
        '1. Search across sessions of this tenant (omit `sessions` to search all of them; all terms in `text` must appear in one message, or use `regex`):',
        '   {"command":"search","params":{"text":["DistinctiveTerm"],"limit":15}}',
        '2. Read a session verbatim from a coordinate (pass `session` and the `after` reference from a map line; `read` has no `limit`; omit `after` to start at the beginning of that session):',
        '   {"command":"read","params":{"session":"ses_a","after":"<after-ref>"}}',
        '3. Continue from a read response `next` token:',
        '   {"command":"read","params":{"session":"ses_a","cursor":"<next-token>"}}',
        '4. Chronological state: when a value or plan was revised, later positions supersede earlier ones.',
        'Map and ledger labels `e<number>` are chronological markers; to read verbatim, pass the `session` and `after` reference printed in the map line.',
      ].join('\n'),
    )
  })

  it('parses carried meta, grouped ledgers, spines and map lines from prior folded entries', () => {
    const lines = [
      '  [OMNE_FOLD_META epoch=14 inv=2630 mut=512 dup=3 steps=0]  ',
      '### session="ses_a"',
      'e3: first user statement',
      'e12: second statement',
      '  e15: indented ledger must not match',
      '### session=""',
      'e14: no archive',
      '  [e9 ASST [->read]: root cause]',
      '[e10 ACT]: edit_file(app.ts)->exit=1 [TS2322]',
      '[e11 TOOL]: unknown tag',
      '[e13 ASST]: mentions ACT in body',
      'not a spine [e16 ASST]: body',
      '  - e2..e5 (session="ses_a", after="ref_x"): [anchor] note',
      '- e6..e9: [anchor2] note',
      '[notmap',
    ].join('\n')
    const nonPrior = plain(
      'ref_user_02',
      'user',
      'e98: not ledger\n[OMNE_FOLD_META epoch=99 inv=9 mut=9 dup=9 steps=0]',
      5,
    )
    const parsed = parsePriorArtifacts([priorText(lines), nonPrior])
    expect(parsed.blocks).toBe(1)
    expect(parsed.meta).toEqual({ epoch: 14, inv: 2630, mut: 512, dup: 3, steps: 0 })
    expect(parsed.carriedMax).toBe(14)
    expect([...parsed.ledger.keys()]).toEqual([3, 12, 14])
    expect(parsed.ledger.get(3)).toMatchObject({ archive: 'ses_a', text: 'first user statement' })
    expect(parsed.ledger.get(12)).toMatchObject({ archive: 'ses_a', text: 'second statement' })
    expect(parsed.ledger.get(14)).toMatchObject({ archive: null, text: 'no archive' })
    expect(parsed.ledger.has(15)).toBe(false)
    expect(parsed.ledger.has(98)).toBe(false)
    expect(parsed.spine.has(9)).toBe(true)
    expect(parsed.spine.get(9)).toMatchObject({
      ordinal: 9,
      kind: 'assistant',
      tokens: estimateTokens('  [e9 ASST [->read]: root cause]'.trim()) + 1,
      line: '[e9 ASST [->read]: root cause]',
    })
    expect(parsed.spine.get(10)).toMatchObject({ ordinal: 10, kind: 'receipt' })
    expect(parsed.spine.get(13)).toMatchObject({ ordinal: 13, kind: 'assistant' })
    expect(parsed.spine.has(11)).toBe(false)
    expect(parsed.spine.has(16)).toBe(false)
    expect([...parsed.map.keys()]).toEqual([2, 6])
    expect(parsed.map.get(2)).toMatchObject({
      start: 2,
      end: 5,
      tokens: estimateTokens('- e2..e5 (session="ses_a", after="ref_x"): [anchor] note') + 1,
    })
    expect(parsed.map.get(6)).toMatchObject({ start: 6, end: 9 })
  })

  it('keeps carried ledger ordinals from the highest spine and map positions', () => {
    const parsed = parsePriorArtifacts([
      priorText(
        ['### session="s"', 'e1: a', '[e24 ASST]: item', '- e30..e41 (session="s"): [a] b'].join(
          '\n',
        ),
      ),
    ])
    expect(parsed.carriedMax).toBe(41)
  })

  it('numbers fresh ordinals from sorted numeric sequences, shifts and duplicates', () => {
    const out = [
      plain('ref_o_30', 'user', 'a', 2, '30'),
      plain('ref_o_10', 'user', 'b', 0, '10'),
      plain('ref_o_20', 'user', 'c', 1, '20'),
    ]
    expect([...freshOrdinals(out, 5).entries()]).toEqual([
      ['ref_o_10', 10],
      ['ref_o_20', 20],
      ['ref_o_30', 30],
    ])
    const shifted = [
      plain('ref_s_10', 'user', 'a', 0, '10'),
      plain('ref_s_20', 'user', 'b', 1, '20'),
    ]
    expect([...freshOrdinals(shifted, 25).entries()]).toEqual([
      ['ref_s_10', 26],
      ['ref_s_20', 36],
    ])
    expect([...freshOrdinals(shifted, 10).entries()]).toEqual([
      ['ref_s_10', 11],
      ['ref_s_20', 21],
    ])
    expect([...freshOrdinals(shifted, 5).entries()]).toEqual([
      ['ref_s_10', 10],
      ['ref_s_20', 20],
    ])
    const dup = [plain('ref_d_10a', 'user', 'a', 0, '10'), plain('ref_d_10b', 'user', 'b', 1, '10')]
    expect([...freshOrdinals(dup, 0).entries()]).toEqual([
      ['ref_d_10a', 10],
      ['ref_d_10b', 11],
    ])
    const descending = [
      plain('ref_w_20', 'user', 'a', 0, '20'),
      plain('ref_w_10', 'user', 'b', 1, '10'),
    ]
    expect([...freshOrdinals(descending, 0).entries()]).toEqual([
      ['ref_w_20', 20],
      ['ref_w_10', 21],
    ])
  })

  it('falls back to sequential ordinals when any sequence is not a safe integer', () => {
    const nonNumeric = [
      plain('ref_n_1', 'user', 'a', 0, '12abc'),
      plain('ref_n_2', 'user', 'b', 1, '7'),
    ]
    expect([...freshOrdinals(nonNumeric, 3).entries()]).toEqual([
      ['ref_n_1', 4],
      ['ref_n_2', 5],
    ])
    const huge = [
      plain('ref_h_1', 'user', 'a', 0, '99999999999999999999'),
      plain('ref_h_2', 'user', 'b', 1, '2'),
    ]
    expect([...freshOrdinals(huge, 0).entries()]).toEqual([
      ['ref_h_1', 1],
      ['ref_h_2', 2],
    ])
    expect([...freshOrdinals([], 9).entries()]).toEqual([])
  })

  it('renders the baton header only for baton requests', () => {
    const chainInput = makeInput({
      entries: [entry('ref_b_01', 1, userMessage('hello'))],
      originChain: ['ses_0', 'ses_1'],
    }).input
    const chainRequest = {
      kind: 'baton',
      input: chainInput,
      diagnostic: 'custom-reason',
    } as unknown as FoldEncodeRequest
    expect(batonHeaderOf({ ...chainRequest, kind: 'compaction' }, 'ses_cur')).toBe('')
    expect(batonHeaderOf(chainRequest, 'ses_cur')).toBe(
      [
        '[OMNE_CONTINUITY_BATON_V1]',
        '[Kernel Session Handoff Baton | archive=`ses_cur` | origin_chain=`ses_0 -> ses_1 -> ses_cur` | reason=`custom-reason`]',
        'All ancestor session logs remain immutable and searchable/readable verbatim in this tenant via `Sessions`; use the map coordinates below (`session` and `after`) to read any ancestor session around a position.',
      ].join('\n'),
    )
    const bareInput = makeInput({ entries: [entry('ref_b_02', 1, userMessage('hello'))] }).input
    const bareRequest = { kind: 'baton', input: bareInput } as unknown as FoldEncodeRequest
    expect(batonHeaderOf(bareRequest, null)).toContain(
      '[Kernel Session Handoff Baton | archive=`none` | origin_chain=`none` | reason=`degradation-sensor`]',
    )
    expect(batonHeaderOf(bareRequest, 'ses_only')).toContain(
      'archive=`ses_only` | origin_chain=`ses_only` | reason=`degradation-sensor`',
    )
  })

  it('names each ancestor once and only the nearest eight of a long chain', () => {
    const originChain = ['ses_0', 'ses_0', ...Array.from({ length: 12 }, (_, at) => `ses_${at}`)]
    const { input } = makeInput({
      entries: [entry('ref_b_03', 1, userMessage('hello'))],
      originChain,
    })
    const header = batonHeaderOf(
      { kind: 'baton', input } as unknown as FoldEncodeRequest,
      'ses_cur',
    )
    const nearest = [5, 6, 7, 8, 9, 10, 11].map(at => `ses_${at}`).join(' -> ')
    expect(header).toContain(`origin_chain=\`... -> ${nearest} -> ses_cur\``)
  })
})

describe('prior artifact line anchors', () => {
  it('reads back the fractional mutation estimate an epoch leaves, so the next epoch keeps its progress', () => {
    const text = [
      '[OMNE_WZ_SPINE_V3]',
      '[OMNE_FOLD_META epoch=2 inv=6556 mut=112.88 dup=0 steps=0]',
    ].join('\n')
    const parsed = parsePriorArtifacts([priorText(text)])
    expect(parsed.meta).toEqual({ epoch: 2, inv: 6556, mut: 112.88, dup: 0, steps: 0 })
  })

  it('only accepts whole meta lines and multi-digit counters', () => {
    const parsed = parsePriorArtifacts([
      priorText(
        [
          '[OMNE_FOLD_META epoch=3 inv=40 mut=50 dup=12 steps=0]',
          'note [OMNE_FOLD_META epoch=91 inv=1 mut=1 dup=1 steps=0]',
          '[OMNE_FOLD_META epoch=92 inv=1 mut=1 dup=1 steps=0] trailing',
        ].join('\n'),
      ),
    ])
    expect(parsed.meta).toEqual({ epoch: 3, inv: 40, mut: 50, dup: 12, steps: 0 })
  })

  it('only accepts whole session group headers and leading map lines', () => {
    const parsed = parsePriorArtifacts([
      priorText(
        [
          '### session="ses_ok"',
          'e1: kept in ses_ok',
          'see ### session="ses_bad"',
          'e2: still ses_ok',
          '### session="ses_tail" trailing',
          'e3: still ses_ok after tail',
          'note - e50..e60: [x] y',
        ].join('\n'),
      ),
    ])
    expect([...parsed.ledger.values()].map(item => item.archive)).toEqual([
      'ses_ok',
      'ses_ok',
      'ses_ok',
    ])
    expect(parsed.map.size).toBe(0)
    expect(parsed.carriedMax).toBe(3)
  })

  it('ignores bracketed prose lines from older summaries that are not spine lines', () => {
    const parsed = parsePriorArtifacts([
      priorText(
        [
          '[earlier ASST notes] the model suggested a plan',
          '[eventually ACT]: something happened',
          '[e7 ASST]: real spine line',
        ].join('\n'),
      ),
    ])
    expect([...parsed.spine.keys()]).toEqual([7])
    expect(parsed.carriedMax).toBe(7)
  })

  it('scores carried spine lines by an early mutating arrow only', () => {
    const early = '[e9 ASST [->edit_file]: root cause fixed value=2'
    const late = `[e10 ASST]: ${'plain words '.repeat(6)} -> moved later`
    const parsed = parsePriorArtifacts([priorText([early, late].join('\n'))])
    expect(parsed.spine.get(9)?.signal).toBe(scoreAssistantSignal(early, true))
    expect(parsed.spine.get(10)?.signal).toBe(scoreAssistantSignal(late, false))
    expect(scoreAssistantSignal(early, true)).not.toBe(scoreAssistantSignal(early, false))
    expect(scoreAssistantSignal(late, true)).not.toBe(scoreAssistantSignal(late, false))
  })
})

describe('encodeFoldedState', () => {
  const meta = { epoch: 1, inv: 100, mut: 0, dup: 0, steps: 0 }

  it('emits every epistemic rule line and never adds empty sections', () => {
    const { input, summarized } = summarizedFor([
      entry('ref_e_01', 1, userMessage('keep this rule')),
      entry('ref_e_02', 2, assistantMessage('acknowledged')),
    ])
    const text = encodeFoldedState({
      input,
      summarized,
      kind: 'compaction',
      genre: 'dialogue',
      configuration: DEFAULT_COMPACTION_CONFIGURATION,
      budgetTokens: 2000,
      meta,
    })
    expect(text).toContain('Epistemic & Attribution Rules for Session Recall:')
    expect(text).toContain('- User-Stated vs Assistant-Suggested:')
    expect(text).toContain('explicitly report BOTH conflicting statements.')
    expect(text).toContain('- Whole-Timeline Macro Progression:')
    expect(text).toContain('- No Hallucination:')
    expect(text.split('\n').length).toBeGreaterThan(20)
    expect(text.startsWith('\n')).toBe(false)
    expect(text.endsWith('\n')).toBe(false)
    expect(text).not.toContain('\n\n\n')
  })

  it('numbers fresh entries without counting prior folded entries', () => {
    const prior = entry(
      'ref_z_00',
      1,
      compactionEntryMessage('### session="ses_old"\ne5: carried statement', {
        from: refOf('ref_z_00'),
        to: refOf('ref_z_00'),
      }),
    )
    const entries: Entry[] = [
      prior,
      entry('ref_z_10', 10, userMessage('fresh alpha statement')),
      entry('ref_z_20', 20, userMessage('fresh beta statement')),
    ]
    const { input, summarized } = summarizedFor(entries)
    const text = encodeFoldedState({
      input,
      summarized,
      kind: 'compaction',
      genre: 'dialogue',
      configuration: DEFAULT_COMPACTION_CONFIGURATION,
      budgetTokens: 4000,
      meta,
    })
    expect(text).toContain('e10: fresh alpha statement')
    expect(text).toContain('e20: fresh beta statement')
    expect(text).not.toContain('e15: fresh alpha statement')
    expect(text).not.toContain('e25: fresh beta statement')
  })

  it('caps the map by the window share even with a large text budget', () => {
    const entries: Entry[] = Array.from({ length: 400 }, (_, index) =>
      entry(
        `ref_m_${String(index).padStart(3, '0')}`,
        index + 1,
        userMessage(
          `Phase ${index}: inspect Symbol${index} value=${index} in /repo/area_${index}/file_${index}.ts.`,
        ),
      ),
    )
    const { input, summarized } = summarizedFor(entries)
    const sized = (provided: string) => ({
      ...input,
      target: {
        ...input.target,
        profile: {
          ...input.target.profile,
          profile: {
            ...input.target.profile.profile,
            definition: {
              ...input.target.profile.profile.definition,
              context: {
                ...input.target.profile.profile.definition.context,
                window: { ...input.target.profile.profile.definition.context.window, provided },
              },
            },
          },
        },
      },
    })
    const mapLinesOf = (provided: string) => {
      const text = encodeFoldedState({
        input: sized(provided),
        summarized,
        kind: 'compaction',
        genre: 'dialogue',
        configuration: DEFAULT_COMPACTION_CONFIGURATION,
        budgetTokens: 10_000,
        meta,
      })
      const at = text.indexOf('## Whole-Timeline Stratified')
      return at < 0
        ? null
        : text
            .slice(at)
            .split('\n')
            .filter(line => line.startsWith('- e'))
    }
    const small = mapLinesOf('20000')
    const large = mapLinesOf('1000000')
    expect(small?.length ?? 0).toBeGreaterThan(0)
    expect(large?.length ?? 0).toBeGreaterThan(small?.length ?? 0)
    expect(mapLinesOf('1000')).toBeNull()
  })

  it('carries map lines that have no session or after coordinate', () => {
    const parsed = parsePriorArtifacts([priorText('- e1..e4: [Anchor] e1 U:start')])
    expect([...parsed.map.keys()]).toEqual([1])
    expect(parsed.map.get(1)).toMatchObject({
      start: 1,
      end: 4,
      line: '- e1..e4: [Anchor] e1 U:start',
    })
    expect(parsed.carriedMax).toBe(4)
  })

  it('splits room between ledger and spine by genre', () => {
    const entries: Entry[] = Array.from({ length: 60 }, (_, index) =>
      entry(
        `ref_g_${String(index).padStart(3, '0')}`,
        index + 1,
        userMessage(`Never forget note ${index}: keep /repo/file_${index}.ts unchanged.`),
      ),
    )
    const { input, summarized } = summarizedFor(entries)
    const make = (genre: 'dialogue' | 'trajectory') =>
      encodeFoldedState({
        input,
        summarized,
        kind: 'compaction',
        genre,
        configuration: DEFAULT_COMPACTION_CONFIGURATION,
        budgetTokens: 2500,
        meta,
      })
    const countLedger = (text: string) =>
      text
        .slice(
          text.indexOf('## Chronological User-Turn Ledger'),
          text.indexOf('## Folded Chronological Milestone'),
        )
        .split('\n')
        .filter(line => /^e\d+: /.test(line)).length
    const dialogue = countLedger(make('dialogue'))
    const trajectory = countLedger(make('trajectory'))
    expect(trajectory).toBeGreaterThan(0)
    expect(dialogue).toBeGreaterThan(trajectory)
  })

  it('gives the baton a shorter map than a compaction block', () => {
    const entries: Entry[] = Array.from({ length: 400 }, (_, index) =>
      entry(
        `ref_k_${String(index).padStart(3, '0')}`,
        index + 1,
        userMessage(
          `Step ${index}: verify Marker${index} at /repo/zone_${index}/part_${index}.ts.`,
        ),
      ),
    )
    const { input, summarized } = summarizedFor(entries)
    const wide = {
      ...input,
      target: {
        ...input.target,
        profile: {
          ...input.target.profile,
          profile: {
            ...input.target.profile.profile,
            definition: {
              ...input.target.profile.profile.definition,
              context: {
                ...input.target.profile.profile.definition.context,
                window: {
                  ...input.target.profile.profile.definition.context.window,
                  provided: '1000000',
                },
              },
            },
          },
        },
      },
    }
    const mapTokens = (kind: 'compaction' | 'baton', budgetTokens: number) => {
      const text = encodeFoldedState({
        input: wide,
        summarized,
        kind,
        genre: 'dialogue',
        configuration: DEFAULT_COMPACTION_CONFIGURATION,
        budgetTokens,
        meta,
      })
      const at = text.indexOf('## Whole-Timeline Stratified')
      return estimateTokens(text.slice(at))
    }
    // An episode is taken whole or not at all, so one budget alone can round both to the same.
    const total = (kind: 'compaction' | 'baton') =>
      [5000, 5500, 6000, 6500, 7000].reduce((sum, budget) => sum + mapTokens(kind, budget), 0)
    expect(total('baton')).toBeLessThan(total('compaction'))
    expect(total('baton')).toBeGreaterThan(0)
  })
})
