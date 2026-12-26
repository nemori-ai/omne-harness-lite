import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type {
  ApplyCommitResult,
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
export class ScopeReplay<P> {
  readonly states = new Map<string, ScopeState>()
  /** By session, the last record that needs no second look: a sync goes on after it. */
  readonly settledThrough = new Map<string, EntryId>()
  readonly #deps: ReplayDeps<P>

  constructor(deps: ReplayDeps<P>) {
    this.#deps = deps
  }

  async #notifyRegistration(bound: Bound, scope: ScopeRef): Promise<void> {
    const state = this.states.get(scope.ref)
    if (this.#deps.stopped() || state === undefined || state.phase === 'failed') return
    try {
      await this.#deps.applied?.({
        ...bound,
        scope,
        keys: Object.freeze([...state.final.keys()]),
        ended: state.phase === 'ended',
      })
    } catch {
      this.#deps.logger.warn('registration applied notification failed')
    }
  }

  async #recover(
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
      const begun = await this.#deps.holder.beginReplay(principal, {
        scope: this.#deps.under(scope, bound.tenant),
        tenant: bound.tenant,
        through,
        supersedes,
      })
      if (this.#deps.stopped()) return
      if (begun.kind !== 'replaying') {
        this.#deps.logger.warn(`beginReplay of ${scope.ref} answered ${begun.kind}`)
        this.states.set(scope.ref, { phase: 'failed', replay: failedReplay })
        return
      }
      failedReplay = begun.replay
      const finished = await this.#deps.holder.finishReplay(principal, {
        replay: begun.replay,
        material: folded.material,
      })
      if (this.#deps.stopped()) return
      if (finished.kind !== 'ready') {
        this.#deps.logger.warn(`finishReplay of ${scope.ref} answered ${finished.kind}`)
        this.states.set(scope.ref, { phase: 'failed', replay: failedReplay })
        return
      }
      this.states.set(scope.ref, {
        phase: finished.state,
        replay: begun.replay,
        recovery: this.#deps.nextRecovery(),
        last,
        final: folded.final,
        revision: finished.registrationRevision,
      })
      await this.#notifyRegistration(bound, scope)
    } catch (cause) {
      this.#deps.logger.warn(`the recovery of ${scope.ref} threw: ${describe(cause)}`)
      if (!this.#deps.stopped())
        this.states.set(scope.ref, { phase: 'failed', replay: failedReplay })
    }
  }

  /** Applies the records after the last one of the scope; false where one of them is still to be applied. */
  async #catchUp(
    read: SessionRecords<P>,
    scope: ScopeRef,
    records: readonly ContextRecord[],
  ): Promise<boolean> {
    const { principal, bound } = read
    const begun = this.states.get(scope.ref)
    const known = begun?.phase === 'open' ? begun.last?.entry : undefined
    for (const record of records.slice(records.findIndex(({ entry }) => entry === known) + 1)) {
      const state = this.states.get(scope.ref)
      if (state === undefined || state.phase !== 'open') return state?.phase === 'ended'
      const { commit } = record.input.commit
      let answer: ApplyCommitResult
      try {
        answer = await this.#deps.holder.applyCommit(
          principal,
          chained(record.input, state.last?.input.commit ?? null),
        )
      } catch (cause) {
        this.#deps.logger.warn(`applyCommit of ${commit} threw: ${describe(cause)}`)
        return false
      }
      if (this.#deps.stopped()) return false
      switch (answer.kind) {
        case 'applied': {
          const final = new Map(state.final)
          if (record.input.kind === 'registration') applyChange(final, record.input.change)
          this.states.set(scope.ref, {
            ...state,
            phase: endsScope(record.input) ? 'ended' : 'open',
            last: record,
            final,
            revision: answer.registrationRevision,
          })
          if (record.input.kind === 'registration' || endsScope(record.input))
            await this.#notifyRegistration(bound, scope)
          continue
        }
        case 'invalid':
          if (answer.reason === 'out-of-order') return this.#again(read, scope)
          this.#deps.logger.error(`applyCommit of ${commit} answered ${answer.reason}`)
          return false
        case 'refused':
          if (answer.reason === 'replay-incomplete') return this.#again(read, scope)
          if (answer.reason === 'scope-ended')
            this.states.set(scope.ref, { ...state, phase: 'ended' })
          else this.#deps.logger.warn(`applyCommit of ${commit} was refused: ${answer.reason}`)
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
  async #again(read: SessionRecords<P>, scope: ScopeRef): Promise<boolean> {
    const complete = await read.complete()
    if (complete === undefined || this.#deps.stopped()) return false
    const records = complete.get(scope.ref)?.records ?? []
    await this.#recover(read.principal, read.bound, scope, records, this.states.get(scope.ref))
    const phase = this.states.get(scope.ref)?.phase
    return phase !== undefined && phase !== 'failed'
  }

  async #apply(read: SessionRecords<P>): Promise<Synced> {
    let settled = true
    for (const [ref, { scope, records }] of read.scopes) {
      if (this.#deps.stopped()) return STOPPED
      this.#deps.remember(ref, read.bound)
      const phase = this.states.get(ref)?.phase
      if (phase === undefined || phase === 'failed')
        settled = (await this.#again(read, scope)) && settled
      else if (phase === 'open') settled = (await this.#catchUp(read, scope, records)) && settled
    }
    if (settled && !this.#deps.stopped() && read.through !== null)
      this.settledThrough.set(read.key, read.through)
    return SYNCED
  }

  /** The records of a session from where the last sync settled, or all of them; and the way to all of them. */
  async #recordsFrom(
    bound: Bound,
    from: 'settled' | 'start',
  ): Promise<Readonly<{ ok: SessionRecords<P> }> | Extract<Synced, { kind: 'unavailable' }>> {
    const key = this.#deps.keyOf(bound)
    if (key === undefined) return UNMINTED
    const after = (from === 'settled' ? this.settledThrough.get(key) : null) ?? null
    const read = await this.#deps.readRecords(bound, after)
    if (read.kind === 'unavailable') return read
    let whole: Promise<ReadonlyMap<string, ScopeRecords> | undefined> | undefined
    const complete = () =>
      (whole ??=
        after === null
          ? Promise.resolve(read.scopes)
          : this.#deps
              .readRecords(bound, null)
              .then(all => (all.kind === 'read' ? all.scopes : undefined)))
    return { ok: { ...read, bound, key, complete } }
  }

  async sync(bound: Bound): Promise<Synced> {
    const read = await this.#recordsFrom(bound, 'settled')
    return 'ok' in read ? this.#apply(read.ok) : read
  }

  async syncFor(bound: Bound, wanted: ScopeRef): Promise<Synced> {
    const read = await this.#recordsFrom(bound, 'start')
    if (!('ok' in read)) return read
    const applied = await this.#apply(read.ok)
    if (applied.kind !== 'synced' || read.ok.scopes.has(wanted.ref)) return applied
    const listed = await this.#deps.readScopes(bound)
    if (this.#deps.stopped()) return STOPPED
    if ('failure' in listed)
      return { kind: 'unavailable', diagnostic: `the session scopes: ${listed.failure}` }
    const binding = listed.ok.find(item => item.scope === wanted.ref)
    if (binding === undefined)
      return { kind: 'unavailable', diagnostic: 'the session does not list the scope' }
    if (binding.ended !== null) return { kind: 'ended' }
    const state = this.states.get(wanted.ref)
    if (state === undefined || state.phase === 'failed')
      await this.#recover(read.ok.principal, bound, wanted, [], state)
    return SYNCED
  }
}
