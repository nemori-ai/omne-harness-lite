import type { SessionId } from '@omne-harness/session-contract'
import type { LoggedSession } from './log-port.ts'
import type { CompiledQuery } from './query.ts'
import { behindOf, headsOf, sameStamp, type Remembered } from './search-memo.ts'
import type { SearchDeps, SearchInput } from './search-run.ts'

// Which sessions a search is about, as the list of them says now, and how far the index is behind.

export type Scope = Readonly<{
  inScope(session: SessionId): boolean
  /** The sessions in scope, however many; null: every one there is. */
  within: ReadonlySet<SessionId> | null
  /** The same when they are few enough to ask the index for; null: it is not told. */
  only: readonly SessionId[] | null
  /** Sessions not searched: which workspaces they have attached was not written down. */
  unplaced: number
}>

type Placed = Readonly<{ placed: readonly LoggedSession[]; unplaced: number }>

function placedIn(workspace: string | null, asked: readonly LoggedSession[]): Placed {
  if (workspace === null) return { placed: asked, unplaced: 0 }
  return {
    placed: asked.filter(item => item.workspaces?.includes(workspace) === true),
    unplaced: asked.filter(item => item.workspaces === null).length,
  }
}

export function scopeOf(query: CompiledQuery, sessions: readonly LoggedSession[]): Scope {
  const named = query.scope.kind === 'sessions' ? new Set(query.scope.sessions) : null
  const { archived, workspace } = query
  if (named === null && archived === 'all' && workspace === null)
    return { inScope: () => true, within: null, only: null, unplaced: 0 }
  const asked = sessions
    .filter(item => named === null || named.has(item.session))
    .filter(item => archived === 'all' || item.archived === (archived === 'archived'))
  const { placed, unplaced } = placedIn(workspace, asked)
  const within = new Set(placed.map(item => item.session))
  return {
    inScope: session => within.has(session),
    within,
    only: within.size <= query.spec.limits.maxScopeSessions ? [...within] : null,
    unplaced,
  }
}

export async function headsNow(
  deps: SearchDeps,
  tenant: SearchInput['tenant'],
  held: Remembered | undefined,
): Promise<Pick<Remembered, 'heads' | 'sessions'> | null> {
  await deps.log.settle?.()
  const stamp = await deps.log.stamp(tenant)
  if ('failure' in stamp) return null
  if (held !== undefined && sameStamp(held.heads, stamp.ok)) return held
  const listed = await deps.log.sessions(tenant)
  return 'failure' in listed ? null : { heads: headsOf(listed.ok), sessions: listed.ok }
}

export function lagOf(
  known: Remembered | undefined,
  covered: Remembered['covered'] | undefined,
  sessions: readonly LoggedSession[],
) {
  const same = known !== undefined && covered === known.covered && sessions === known.sessions
  return same ? known.behind : behindOf(sessions, covered)
}

