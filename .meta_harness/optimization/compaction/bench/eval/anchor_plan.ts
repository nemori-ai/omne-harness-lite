// Run the product's own retention planner (planDefaultCompaction of the default provider) on recorded
// histories, so the retention is the checkout's own code (the anchor or a candidate), not a copy. Input:
// JSON lines {id, window, tokens: number[], pairs: [callIndex, resultIndex][], roles: string[],
// calls: string[][], results: (string | null)[]}; output: JSON lines {id, kind, retained: number[],
// reason?}. A message's measured size is its token count; the planner measures messages only (no system
// prompt or tools), as the product does for retention. The plan is then judged by the product's
// judgeCompaction over the session's real roles and call pairs; a plan it rejects comes back as kind
// "rejected", as the session would refuse that compaction.
// Run: node --conditions=source --experimental-strip-types --no-warnings anchor_plan.ts < in > out
import { createInterface } from 'node:readline'
import { planDefaultCompaction } from '../../../../../packages/context/context-compaction/src/default-plan.ts'
import { judgeCompaction, judgeMessage } from '../../../../../packages/common/message/src/index.ts'

type Line = {
  id: string
  window: number
  tokens: number[]
  pairs: [number, number][]
  roles: string[]
  calls: string[][]
  results: (string | null)[]
}

const ID = 'msg_abcdefghijklmnopqrstuv'
const visibility = { toHuman: true, toModel: true }

// A stand-in for recorded message `at` with its real role and call ids; the judge reads only roles,
// visibility, call ids and order, never the text.
function message(line: Line, at: number) {
  const text = { kind: 'text', id: 't', visibility, text: 'x' }
  const role = line.roles[at]
  const blocks =
    role === 'tool'
      ? [{ kind: 'tool_result', id: 'r', visibility, callId: line.results[at] }]
      : role === 'assistant' && line.calls[at]?.length
        ? line.calls[at].map((callId, k) => ({
            kind: 'tool_call',
            id: `c${k}`,
            visibility,
            callId,
            name: 'tool',
            arguments: { kind: 'null' },
          }))
        : [text]
  const judged = judgeMessage({ id: ID, role, blocks })
  if (!('ok' in judged)) throw new Error(`message ${at} (${role}) refused: ${judged.rejected}`)
  return judged.ok
}

function judged(
  line: Line,
  refs: string[],
  coverTo: string,
  retained: readonly string[],
  pairings: unknown,
) {
  const end = refs.indexOf(coverTo)
  const entry = (r: string, at: number) => ({ ref: r, message: message(line, at) })
  const context = {
    origin: refs[0],
    base: { kind: 'initial', pairings },
    covered: refs.slice(0, end + 1).map(entry),
    after: refs.slice(end + 1).map((r, k) => entry(r, end + 1 + k)),
    open: [],
  }
  const record = {
    id: ID,
    role: 'compaction',
    blocks: [{ kind: 'text', id: 's', visibility, text: 'summary' }],
    covers: { from: refs[0], to: coverTo },
    retained,
    derivation: { owner: 'bench', record: 'plan', revision: '1', digest: 'd' },
  }
  return judgeCompaction(record, context as never)
}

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
  const verdict = judged(line, refs, result.coverTo, result.retained, input.history.base.pairings)
  if (!('ok' in verdict))
    return { id: line.id, kind: 'rejected', reason: JSON.stringify(verdict), retained: [] }
  return { id: line.id, kind: 'planned', retained: result.retained.map(r => at.get(r)) }
}

for await (const text of createInterface({ input: process.stdin })) {
  if (text.trim() === '') continue
  process.stdout.write(`${JSON.stringify(await plan(JSON.parse(text) as Line))}\n`)
}
