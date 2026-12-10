// Run the product's own retention planner (planDefaultCompaction of the default provider) on recorded
// histories, so the anchor's stage-0 choice is the shipped code, not a copy. Input: JSON lines
// {id, window, tokens: number[], pairs: [callIndex, resultIndex][]}; output: JSON lines
// {id, kind, retained: number[], reason?}. A message's measured size is its token count; the planner
// measures messages only (no system prompt or tools), as the product does for retention.
// Run: node --conditions=source --experimental-strip-types --no-warnings anchor_plan.ts < in > out
import { createInterface } from 'node:readline'
import { planDefaultCompaction } from '../../../../../packages/context/context-compaction/src/default-plan.ts'

type Line = { id: string; window: number; tokens: number[]; pairs: [number, number][] }

const ref = (at: number) => `e${at}`

async function plan(line: Line) {
  const refs = line.tokens.map((_, at) => ref(at))
  const entries = refs.map((r, at) => ({
    ref: r,
    sequence: String(at),
    message: { id: `m${at}`, role: 'user', blocks: [] },
    // Non-empty so the planner sees material to summarize; it trims only tool-role texts.
    represented: [{ id: `m${at}`, role: 'user', blocks: [] }],
  }))
  const input = {
    outputMessageId: 'summary',
    history: {
      origin: ref(0),
      upper: ref(refs.length - 1),
      epoch: '1',
      base: {
        kind: 'initial',
        pairings: line.pairs.map(([call, result]) => ({ call: ref(call), result: ref(result) })),
      },
      entries,
      logOrder: refs,
      barriers: [],
      protected: [],
    },
    target: {
      profile: {
        profile: { definition: { context: { window: { provided: String(line.window) } } } },
      },
    },
  }
  const at = new Map(refs.map((r, i) => [r, i]))
  const measure = async (retained: readonly string[]) => ({
    ok: String(retained.reduce((sum, r) => sum + (line.tokens[at.get(r) ?? -1] ?? 0), 0)),
  })
  // The planner reads only the fields filled above; the rest of CompactionInput is not consulted.
  const reply = await planDefaultCompaction(input as never, measure as never)
  if ('failure' in reply)
    return { id: line.id, kind: 'failure', reason: JSON.stringify(reply.failure) }
  const result = reply.ok
  if (result.kind !== 'planned')
    return { id: line.id, kind: result.kind, reason: result.reason, retained: [] }
  return { id: line.id, kind: 'planned', retained: result.retained.map(r => at.get(r)) }
}

for await (const text of createInterface({ input: process.stdin })) {
  if (text.trim() === '') continue
  process.stdout.write(`${JSON.stringify(await plan(JSON.parse(text) as Line))}\n`)
}
