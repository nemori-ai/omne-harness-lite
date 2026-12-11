import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  cancelEstablished,
  judgeCompactionRequest,
  type CommitReceipt,
  type CompactionRequestOutcome,
  type CompactionRequestQuestion,
  type SessionAccess,
  type SessionFailure,
  type SessionOperationId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { CommandHandler } from './command.ts'
import { readSnapshot } from './qualify.ts'
import type { Reads } from './reads.ts'

type Asked<P> = SessionAccess<P> & Readonly<{ operation: SessionOperationId }>
type Answer = Outcome<CompactionRequestOutcome, SessionFailure>

const standingOf = (work: WorkSnapshot): CompactionRequestQuestion['standing'] =>
  work.lifecycle === 'archived' ? 'archived' : work.frozen === null ? 'open' : 'frozen'

function runOf(work: WorkSnapshot): CompactionRequestQuestion['run'] {
  if (work.run.kind !== 'active') return 'none'
  return cancelEstablished(work, work.run.run) ? 'ending' : 'running'
}

function refusalOf(work: WorkSnapshot): SessionFailure {
  return work.frozen === null ? { kind: 'archived' } : { kind: 'frozen', verdict: work.frozen }
}

/** A person asks the session to compact: judged where it is taken in, kept as one fact; the coordinator opens the run that only compacts. */
export function createCompacting<P>(
  input: Readonly<{ reads: Reads<P>; handle: CommandHandler<P> }>,
) {
  const { reads, handle } = input

  const once = async (asked: Asked<P>): Promise<Answer> => {
    const { principal, tenant, session, operation } = asked
    const access = { principal, tenant, session }
    const read = await reads.session('intake', 'readWaiting', access, view =>
      readSnapshot(view, access, 'compactSession'),
    )
    if ('failure' in read) return read
    const known = await reads.session('intake', 'queryOperation', access, view =>
      view.queryOperation({ ...access, operation }),
    )
    if ('failure' in known) return known
    const work = read.ok
    const answer = judgeCompactionRequest({
      eligible: true,
      replayed: known.ok.kind === 'committed',
      standing: standingOf(work),
      pending: work.compactionRequest !== undefined,
      run: runOf(work),
    })
    if (answer.kind === 'refused') return fail(refusalOf(work))
    if (known.ok.kind === 'committed')
      return succeed({ kind: 'recalled', receipt: known.ok.receipt })
    if (work.compactionRequest !== undefined)
      return succeed({ kind: 'already', request: work.compactionRequest })
    if (answer.kind !== 'accepted') return fail({ kind: 'changed', revision: work.revision })
    const command = { kind: 'requestCompaction', input: { tenant, session, operation } } as const
    const committed = await handle('intake', command, principal)
    if ('failure' in committed) return committed
    const receipt = committed.ok as CommitReceipt
    return succeed({ kind: 'accepted', starts: answer.starts, receipt })
  }

  return async (asked: Asked<P>): Promise<Answer> => {
    const answer = await once(asked)
    // Another request was kept between the read and the commit: read again, and answer that one.
    return 'failure' in answer && answer.failure.kind === 'changed' ? once(asked) : answer
  }
}
