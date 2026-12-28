import type { VisibleHistoryEntry } from '@omne-harness/agent-contract'
import { judgeMessage, type RecordEntryRef } from '@omne-harness/message'
import { callHandover } from '@omne-harness/context-compaction'
import { describe, expect, it } from 'vitest'
import { estimateTokens } from '../src/folded-text.ts'

const visibility = { toHuman: true, toModel: true }
const REF = {
  storage: 'local',
  key: 'k-1',
  mediaType: 'image/png',
  bytes: '11',
  digest: `sha256:${'a'.repeat(64)}`,
}
let made = 0
function entry(
  role: string,
  blocks: readonly Readonly<Record<string, unknown>>[],
  more: Partial<VisibleHistoryEntry> = {},
): VisibleHistoryEntry {
  made += 1
  const judged = judgeMessage({
    id: `msg_0123456789abcdefghjkmn${String(made)}`,
    role,
    blocks: blocks.map((block, at) => ({
      id: `b${String(made)}-${String(at)}`,
      visibility,
      ...block,
    })),
  })
  if (!('ok' in judged)) throw new Error(JSON.stringify(judged))
  const ref = `entry:${String(made)}` as RecordEntryRef
  return { ref, sequence: String(made), message: judged.ok, represented: [], ...more }
}
const text = (words: string) => ({ kind: 'text', text: words })
const call = (
  name: string,
  args: Readonly<Record<string, string>>,
  callId = `c${String(made)}`,
) => ({
  kind: 'tool_call',
  callId,
  name,
  arguments: {
    kind: 'object',
    entries: Object.entries(args).map(([key, value]) => ({
      key,
      value: { kind: 'string', value },
    })),
  },
})
const result = (callId: string, words: string, more = {}) =>
  entry('tool', [{ kind: 'tool_result', callId, ...more }, text(words)])

const WORK = [
  entry('user', [text('Please add a table of results to report.md')]),
  entry('assistant', [text('On it.'), call('Edit', { path: 'report.md' }, 'e1')]),
  result('e1', 'edited 1 file'),
  entry('assistant', [call('Bash', { command: 'pnpm test' }, 'b1')]),
  result('b1', 'exit=1 2 failed', { outcome: 'failed' }),
  entry('assistant', [text('The table is in; two tests fail.')]),
  entry('user', [{ kind: 'image', ref: REF, transcript: null }, text('Look at this picture')]),
  entry('assistant', [text('I see a chart.')]),
]

describe('what a live call is told of a history it cannot take as it was', () => {
  it('says what the person said and what was changed or failed, in plain words with nothing to look up by', () => {
    const { earlier, doing, folds } = callHandover(WORK)
    const told = earlier(2000)
    expect(told).toContain('Please add a table of results to report.md')
    expect(told).toContain('Look at this picture')
    expect(told).toMatch(/report\.md/u)
    expect(told).toMatch(/pnpm test/u)
    expect(told).not.toMatch(/\be\d+[:\]]|Sessions|session=|archive|sha256:|"storage"/u)
    expect(doing).toBeNull()
    expect(folds.size).toBe(0)
  })

  it('keeps near the tokens it is given', () => {
    const long = Array.from({ length: 200 }, (_, at) =>
      entry('user', [
        text(`Request ${String(at)}: ${'please check the numbers again '.repeat(4)}`),
      ]),
    )
    for (const tokens of [300, 800, 2000]) {
      const told = callHandover(long).earlier(tokens)
      expect(estimateTokens(told)).toBeLessThan(tokens * 1.3)
      expect(told).toContain('Request 199')
    }
  })

  it('says what the agent is in the middle of, its latest actions only, and nothing once it has answered', () => {
    const going = [
      ...WORK,
      entry('user', [text('Fix the two tests')]),
      ...Array.from({ length: 7 }, (_, at) =>
        entry('assistant', [call('Read', { path: `t${String(at)}.ts` }, `r${String(at)}`)]),
      ),
    ]
    const { doing } = callHandover(going)
    expect(doing).toContain('t6.ts')
    expect(doing).toContain('t2.ts')
    expect(doing).not.toContain('t1.ts')
    expect(callHandover([...going, entry('assistant', [text('Done.')])]).doing).toBeNull()
  })

  it('names what is itself told short, and carries what it told on', () => {
    const first = callHandover(WORK)
    expect(first.folds.size).toBe(0)
    const fold = entry('system_reminder', [
      text('[OMNE_CONTINUITY_BATON_V1]\n## User-Turn Ledger\ne3: The budget is 40 dollars\n'),
    ])
    const { folds, earlier } = callHandover([fold, ...WORK])
    expect([...folds]).toEqual([fold.ref])
    expect(earlier(2000)).toContain('The budget is 40 dollars')
  })

  it('has nothing to tell of an empty history', () => {
    const { earlier, doing, folds } = callHandover([])
    expect([earlier(500), doing, folds.size]).toEqual(['', null, 0])
  })
})
