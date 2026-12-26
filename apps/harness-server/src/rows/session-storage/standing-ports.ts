import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  SessionFailure,
  SessionListFilter,
  SessionListPage,
  SessionTransactionPort,
} from '@omne-harness/session-contract'
import { DIRECTORY_UNREAD, type TenantDirectory } from './tenant-directory.ts'

const OWNER = 'apps/harness-server/session-storage'

type CommitInput<P> = Parameters<SessionTransactionPort<P>['commit']>[0]
type Standing = Pick<TenantDirectory, 'standing'>

const unavailable = (diagnostic: string): Outcome<never, SessionFailure> =>
  fail<SessionFailure>({ kind: 'unavailable', owner: OWNER, diagnostic })

/** A view bound to one tenant: every port answers only while that tenant is held here. */
export function unregisteredTenantIsAbsent<P>(
  view: SessionTransactionPort<P>,
  directory: Standing,
  tenantText: string | null,
): SessionTransactionPort<P> {
  if (tenantText === null) return view
  const absent = (action: string) =>
    Promise.resolve(fail<SessionFailure>({ kind: 'denied', action }))
  const guard =
    <A extends unknown[], R>(action: string, call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      const standing = await directory.standing(tenantText)
      if (standing === 'held') return call(...args)
      return (standing === 'absent' ? absent(action) : unavailable(DIRECTORY_UNREAD)) as Promise<R>
    }
  const commit = guard(
    'commit',
    (input: CommitInput<P>): Promise<Outcome<unknown, SessionFailure>> => view.commit(input),
  )
  return {
    ...view,
    commit: commit as SessionTransactionPort<P>['commit'],
    readWork: guard('readWork', view.readWork),
    readCurrentScope: guard('readCurrentScope', view.readCurrentScope),
    readCall: guard('readWork', view.readCall),
    readInput: guard('readInput', view.readInput),
    queryOperation: guard('queryOperation', view.queryOperation),
    queryControlOperation: guard('queryControlOperation', view.queryControlOperation),
    readModelSelection: guard('readModelSelection', view.readModelSelection),
    history: {
      begin: guard('history.begin', view.history.begin),
      next: guard('history.next', view.history.next),
      since: guard('history.since', view.history.since),
      readEntry: guard('history.readEntry', view.history.readEntry),
      readModelView: guard('history.readModelView', view.history.readModelView),
      readForkPoint: guard('history.readModelView', view.history.readForkPoint),
      readCompactionContext: guard(
        'history.readCompactionContext',
        view.history.readCompactionContext,
      ),
    },
  }
}

export const LIST_WAIT_MS = 2000

const within = (ms: number, wait: Promise<unknown>): Promise<void> =>
  new Promise(resolve => {
    const timer = setTimeout(resolve, ms)
    const done = (): void => {
      clearTimeout(timer)
      resolve()
    }
    wait.then(done, done)
  })

/** A list is read after what this process's sessions of the tenant left for it is written, or after the wait
 *  limit, and one narrowed to DRBs once the rows of an earlier version say what each session selects: who archived, unarchived or renamed a session here sees it in the next list. Others follow by notice. */
export function listsAfterOwnProjections<P>(
  port: SessionTransactionPort<P>,
  shown: (tenant: string) => Promise<void>,
  { waitMs = LIST_WAIT_MS, filled }: Readonly<{ waitMs?: number; filled?: Promise<unknown> }> = {},
): SessionTransactionPort<P> {
  const inner = port.directory
  if (inner === undefined) return port
  const after =
    <I extends Readonly<{ tenant: TenantId; filter?: SessionListFilter }>, R>(
      read: (input: I) => Promise<R>,
    ) =>
    async (input: I): Promise<R> => {
      if (input.filter?.drbs !== undefined) await filled
      const text = tenantCodec.encode(input.tenant)
      if (text.ok) await within(waitMs, shown(text.value))
      return read(input)
    }
  return {
    ...port,
    directory: { list: after(inner.list), listArchived: after(inner.listArchived) },
  }
}

/** A tenant nobody registered has no sessions: its lists are empty, not unavailable. */
export function emptyListWhenUnregistered<P>(
  port: SessionTransactionPort<P>,
  directory: Standing,
): SessionTransactionPort<P> {
  const inner = port.directory
  if (inner === undefined) return port
  const emptyWhenUnregistered =
    <I extends Readonly<{ tenant: TenantId }>>(
      read: (input: I) => Promise<Outcome<SessionListPage, SessionFailure>>,
    ) =>
    async (input: I) => {
      const answer = await read(input)
      if (!('failure' in answer) || answer.failure.kind !== 'unavailable') return answer
      const text = tenantCodec.encode(input.tenant)
      return text.ok && (await directory.standing(text.value)) === 'absent'
        ? succeed({ items: [], next: null, completeness: 'complete' as const })
        : answer
    }
  return {
    ...port,
    directory: {
      list: emptyWhenUnregistered(inner.list),
      listArchived: emptyWhenUnregistered(inner.listArchived),
    },
  }
}

/** The lists of a tenant as this process answers them: after its own projections, empty for a tenant nobody registered. */
export function tenantLists<P>(
  port: SessionTransactionPort<P>,
  directory: Standing,
  shown: (tenant: string) => Promise<void>,
  filled: Promise<unknown> = Promise.resolve(),
): SessionTransactionPort<P> {
  return emptyListWhenUnregistered(listsAfterOwnProjections(port, shown, { filled }), directory)
}
