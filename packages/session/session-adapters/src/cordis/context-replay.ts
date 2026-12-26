import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type {
  ContextBlockKey,
  RegistrationRevision,
  ReplayRef,
  RuntimeContextOperations,
  ScopeRef,
} from '@omne-harness/runtime-context-contract'
import type { EntryId, SessionContextScope, SessionId } from '@omne-harness/session-contract'
import { applyChange, chained, endsScope, fold, type ContextRecord } from './context-commits.ts'
import {
  describe,
  type ReadRecords,
  type RecordsRead,
  type ScopeRecords,
} from './context-record-log.ts'
import type { Registered } from './context-scope-readers.ts'

type Bound = Readonly<{ tenant: TenantId; session: SessionId }>

export type ScopesRead = (bound: Bound) => Promise<Outcome<readonly SessionContextScope[], string>>

export type ScopeState =
  | Readonly<{ phase: 'failed'; replay: ReplayRef | null }>
  | Readonly<{
      phase: 'open' | 'ended'
      replay: ReplayRef
      recovery: number
      last: ContextRecord | null
      final: ReadonlyMap<ContextBlockKey, Registered>
      revision: RegistrationRevision
    }>

/** What one read of a session's records found, and the way to all of them. */
type SessionRecords<P> = Omit<Extract<RecordsRead<P>, { kind: 'read' }>, 'kind'> &
  Readonly<{
    bound: Bound
    key: string
    complete(): Promise<ReadonlyMap<string, ScopeRecords> | undefined>
  }>

export type Synced =
  | Readonly<{ kind: 'synced' }>
  | Readonly<{ kind: 'ended' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export const SYNCED = { kind: 'synced' } as const
export const UNMINTED = { kind: 'unavailable', diagnostic: 'unminted tenant' } as const
export const STOPPED = {
  kind: 'unavailable',
  diagnostic: 'the replay sub-plugin has stopped',
} as const

type ReplayDeps<P> = Readonly<{
  holder: RuntimeContextOperations<unknown>
  logger: ReturnType<Context['logger']>
  readRecords: ReadRecords<P>
  readScopes: ScopesRead
  keyOf(bound: Bound): string | undefined
  under(scope: ScopeRef, tenant: TenantId): ScopeRef
  remember(ref: string, bound: Bound): void
  nextRecovery(): number
  applied?(
    event: Bound & Readonly<{ scope: ScopeRef; keys: readonly ContextBlockKey[]; ended: boolean }>,
  ): Promise<void>
  stopped(): boolean
}>

/** Brings the scopes of a session up in Runtime Context and keeps them at the log, reading each record once. */
export function scopeReplay<P>(deps: ReplayDeps<P>) {
  const { holder, logger, readRecords, readScopes, stopped } = deps
  const states = new Map<string, ScopeState>()
  /** By session, the last record that needs no second look: a sync goes on after it. */
  const settledThrough = new Map<string, EntryId>()

  async function notifyRegistration(bound: Bound, scope: ScopeRef): Promise<void> {
    const state = states.get(scope.ref)
    if (stopped() || state === undefined || state.phase === 'failed') return
    try {
      await deps.applied?.({
        ...bound,
        scope,
        keys: Object.freeze([...state.final.keys()]),
        ended: state.phase === 'ended',
      })
    } catch {
      logger.warn('registration applied notification failed')
    }
  }

  async function recover(
    principal: P,
    bound: Bound,
    scope: ScopeRef,
    records: readonly ContextRecord[],
    previous: ScopeState | undefined,
  ): Promise<void> {
    const folded = fold(records).folded()
    const last = records.at(-1) ?? null
    const through = last?.input.commit ?? null
    const supersedes = previous?.replay ?? null
    let failedReplay = supersedes
    try {
      const begun = await holder.beginReplay(principal, {
        scope: deps.under(scope, bound.tenant),
        tenant: bound.tenant,
        through,
        supersedes,
      })
      if (stopped()) return
      if (begun.kind !== 'replaying') {
        logger.warn(`beginReplay of ${scope.ref} answered ${begun.kind}`)
        states.set(scope.ref, { phase: 'failed', replay: failedReplay })
        return
      }
      failedReplay = begun.replay
      const finished = await holder.finishReplay(principal, {
        replay: begun.replay,
        material: folded.material,
      })
      if (stopped()) return
      if (finished.kind !== 'ready') {
        logger.warn(`finishReplay of ${scope.ref} answered ${finished.kind}`)
        states.set(scope.ref, { phase: 'failed', replay: failedReplay })
        return
      }
      states.set(scope.ref, {
        phase: finished.state,
        replay: begun.replay,
        recovery: deps.nextRecovery(),
        last,
        final: folded.final,
        revision: finished.registrationRevision,
      })
      await notifyRegistration(bound, scope)
    } catch (cause) {
      logger.warn(`the recovery of ${scope.ref} threw: ${describe(cause)}`)
      if (!stopped()) states.set(scope.ref, { phase: 'failed', replay: failedReplay })
    }
  }

  /** Applies the records after the last one of the scope; false where one of them is still to be applied. */
  async function catchUp(
    read: SessionRecords<P>,
    scope: ScopeRef,
    records: readonly ContextRecord[],
  ): Promise<boolean> {
    const { principal, bound } = read
    const begun = states.get(scope.ref)
    const known = begun?.phase === 'open' ? begun.last?.entry : undefined
    for (const record of records.slice(records.findIndex(({ entry }) => entry === known) + 1)) {
      const state = states.get(scope.ref)
      if (state === undefined || state.phase !== 'open') return state?.phase === 'ended'
      const { commit } = record.input.commit
      let answer: Awaited<ReturnType<typeof holder.applyCommit>>
      try {
        answer = await holder.applyCommit(
          principal,
          chained(record.input, state.last?.input.commit ?? null),
        )
      } catch (cause) {
        logger.warn(`applyCommit of ${commit} threw: ${describe(cause)}`)
        return false
      }
      if (stopped()) return false
      switch (answer.kind) {
        case 'applied': {
          const final = new Map(state.final)
          if (record.input.kind === 'registration') applyChange(final, record.input.change)
          states.set(scope.ref, {
            ...state,
            phase: endsScope(record.input) ? 'ended' : 'open',
            last: record,
            final,
            revision: answer.registrationRevision,
          })
          if (record.input.kind === 'registration' || endsScope(record.input))
            await notifyRegistration(bound, scope)
          continue
        }
        case 'invalid':
          if (answer.reason === 'out-of-order') return again(read, scope)
          logger.error(`applyCommit of ${commit} answered ${answer.reason}`)
          return false
        case 'refused':
          if (answer.reason === 'replay-incomplete') return again(read, scope)
          if (answer.reason === 'scope-ended') states.set(scope.ref, { ...state, phase: 'ended' })
          else logger.warn(`applyCommit of ${commit} was refused: ${answer.reason}`)
          return answer.reason === 'scope-ended'
        case 'unavailable':
        case 'unknown':
          return false
        default: {
          const exhaustive: never = answer
          return exhaustive
        }
      }
    }
    return true
  }

  /** Recovers a scope from all its records; false where it did not come up. */
  async function again(read: SessionRecords<P>, scope: ScopeRef): Promise<boolean> {
    const complete = await read.complete()
    if (complete === undefined || stopped()) return false
    const records = complete.get(scope.ref)?.records ?? []
    await recover(read.principal, read.bound, scope, records, states.get(scope.ref))
    const phase = states.get(scope.ref)?.phase
    return phase !== undefined && phase !== 'failed'
  }

  async function apply(read: SessionRecords<P>): Promise<Synced> {
    let settled = true
    for (const [ref, { scope, records }] of read.scopes) {
      if (stopped()) return STOPPED
      deps.remember(ref, read.bound)
      const phase = states.get(ref)?.phase
      if (phase === undefined || phase === 'failed') settled = (await again(read, scope)) && settled
      else if (phase === 'open') settled = (await catchUp(read, scope, records)) && settled
    }
    if (settled && !stopped() && read.through !== null) settledThrough.set(read.key, read.through)
    return SYNCED
  }

  /** The records of a session from where the last sync settled, or all of them; and the way to all of them. */
  async function recordsFrom(
    bound: Bound,
    from: 'settled' | 'start',
  ): Promise<Readonly<{ ok: SessionRecords<P> }> | Extract<Synced, { kind: 'unavailable' }>> {
    const key = deps.keyOf(bound)
    if (key === undefined) return UNMINTED
    const after = (from === 'settled' ? settledThrough.get(key) : null) ?? null
    const read = await readRecords(bound, after)
    if (read.kind === 'unavailable') return read
    let whole: Promise<ReadonlyMap<string, ScopeRecords> | undefined> | undefined
    const complete = () =>
      (whole ??=
        after === null
          ? Promise.resolve(read.scopes)
          : readRecords(bound, null).then(all => (all.kind === 'read' ? all.scopes : undefined)))
    return { ok: { ...read, bound, key, complete } }
  }

  async function sync(bound: Bound): Promise<Synced> {
    const read = await recordsFrom(bound, 'settled')
    return 'ok' in read ? apply(read.ok) : read
  }

  async function syncFor(bound: Bound, wanted: ScopeRef): Promise<Synced> {
    const read = await recordsFrom(bound, 'start')
    if (!('ok' in read)) return read
    const applied = await apply(read.ok)
    if (applied.kind !== 'synced' || read.ok.scopes.has(wanted.ref)) return applied
    const listed = await readScopes(bound)
    if (stopped()) return STOPPED
    if ('failure' in listed)
      return { kind: 'unavailable', diagnostic: `the session scopes: ${listed.failure}` }
    const binding = listed.ok.find(item => item.scope === wanted.ref)
    if (binding === undefined)
      return { kind: 'unavailable', diagnostic: 'the session does not list the scope' }
    if (binding.ended !== null) return { kind: 'ended' }
    const state = states.get(wanted.ref)
    if (state === undefined || state.phase === 'failed')
      await recover(read.ok.principal, bound, wanted, [], state)
    return SYNCED
  }

  return { states, settledThrough, sync, syncFor }
}
