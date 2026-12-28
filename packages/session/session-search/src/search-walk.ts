import type { FrozenCover } from './cursor.ts'
import type { SearchHit } from './hit.ts'
import type { Candidates, CandidateRow, DocId } from './index-port.ts'
import { candidatesAsk, pageFull, spentOut, type Run } from './search-run.ts'

// The index names candidates, newest first, and judges each on the text its row holds: an entry
// never changes, so that text is the log's. No session is opened for it.

export type WalkEnd =
  | Readonly<{ kind: 'done' }>
  | Readonly<{ kind: 'stopped'; spent: boolean; before: DocId }>
  | Readonly<{ kind: 'stale' }>
  | Readonly<{ kind: 'unavailable' }>

export type WalkStart = Readonly<{
  generation: number
  first: Omit<Candidates, 'covered'>
  frozen: readonly FrozenCover[]
}>

// The time a row was appended with is the high part of its number; 0 says none was recorded.
function timeOf(doc: DocId): number | null {
  const at = Number(BigInt(doc) >> 20n)
  return at === 0 ? null : at
}

function hitOf({ doc, session, position, match }: CandidateRow): SearchHit {
  const { kind, part, segment, snippet } = match
  return { session, segment, position, kind, part, at: timeOf(doc), snippet }
}

export async function walkIndex(run: Run, start: WalkStart): Promise<WalkEnd> {
  const { maxCandidates } = run.input.limits
  const frozenAt = new Map(start.frozen.map(([session, through]) => [session, BigInt(through)]))
  // What lies past a frozen cover was the tail scan's to report.
  const wanted = ({ session, revision }: CandidateRow): boolean => {
    const cover = frozenAt.get(session)
    return run.inScope(session) && (cover === undefined || BigInt(revision) <= cover)
  }
  let examined = 0
  for (let batch = start.first; ;) {
    for (const row of batch.rows) {
      if (!wanted(row)) continue
      run.hits.push(hitOf(row))
      if (pageFull(run)) return { kind: 'stopped', spent: false, before: row.doc }
    }
    examined += batch.examined
    if (batch.end === null) return { kind: 'done' }
    // Asked after a batch, never before the first: a page always gets somewhere.
    if (examined >= maxCandidates || spentOut(run))
      return { kind: 'stopped', spent: true, before: batch.end }
    const ask = candidatesAsk(
      run.input,
      start.generation,
      batch.end,
      batch.stamp,
      examined,
      run.only,
    )
    const next = await run.deps.index.candidates(ask)
    if ('failure' in next)
      return { kind: next.failure === 'generation-gone' ? 'stale' : 'unavailable' }
    batch = next.ok
  }
}
