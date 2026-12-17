// The two ends of producer custody besides acknowledgement: abandoning a settled result that no
// consumer will save, and cleaning up once custody ended either way (T4).
import { accountUndelivered, decodeResultVersion } from '@omne-harness/model-contract'
import type {
  AbandonBasis,
  AbandonInput,
  AccountClosure,
  AbandonReceipt,
  CallState,
  CustodyState,
  ModelCallId,
  Revision,
} from '@omne-harness/model-contract'
import type { ModelCommands } from '@omne-harness/model-contract/provider'
import type { BoundCommandAccess } from './initial.ts'
import { authFailure, dispatchOf, missingReceipt, unresolved } from './judge.ts'
import {
  bump,
  expireReads,
  loseKeepAlive,
  originOf,
  releaseMaterial,
  type ModelCommandCore,
} from './state.ts'
import type { CallDocument, TenantDocuments } from './types.ts'
import { digest, invalid } from './value.ts'
import { compareInstants, parseInstant } from '@omne-harness/utc-instant'

/** Whether the caller still wants the entry this call left kept warm at this moment. */
export function wantsWarmth(state: CallState, now: string): boolean {
  const until = state.warmth?.until
  if (until === undefined) return false
  const ends = parseInstant(until)
  const at = parseInstant(now)
  // A clock that cannot be read is no reason to let the wish go: the caller still wants it.
  return !ends.ok || !at.ok || compareInstants(at.value, ends.value) <= 0
}

const REFUSALS: readonly string[] = ['denied', 'invalid', 'conflict']
type AbandonedCustody = Extract<CustodyState, { kind: 'abandoned' }>

const closes = (closure: AccountClosure): boolean =>
  closure?.kind === 'saved' || (closure?.kind === 'refused' && REFUSALS.includes(closure.refusal))

function basisFailure(basis: AbandonBasis) {
  const valid =
    basis?.kind === 'refused'
      ? REFUSALS.includes(basis.refusal)
      : basis?.kind === 'unreadable' && typeof basis.reason === 'string' && basis.reason !== ''
  return valid ? null : invalid('basis', 'not-a-refusal-or-unreadable')
}

/** The custody an abandonment records: the refusal it rests on and a record of its own. */
function abandonment(input: AbandonInput<unknown>, revision: Revision): AbandonedCustody {
  const record = `${input.call}/${input.result}/abandoned`
  return {
    kind: 'abandoned',
    operation: input.operation,
    basis: structuredClone(input.basis),
    record: { owner: 'model-memory', record, revision, digest: digest(input.basis) },
    cleanup: 'pending',
    diagnostic: null,
  }
}

const held = (d: CallDocument['dispatches'][number]): boolean =>
  d.record.keepAlive === true
    ? d.record.terminal === null
    : (d.record.send === 'unknown' && d.record.terminal === null) ||
      [...d.windows.values()].includes('open')

/** Custody ended: the material goes once no read, no write in doubt (on a dispatch not yet ended) and no wish for warmth needs it. */
function cleanUp<P>(
  core: ModelCommandCore<P>,
  tenant: TenantDocuments,
  call: CallDocument,
  id: ModelCallId,
): void {
  if (call.state.custody.kind === 'producer' || call.state.custody.cleanup === 'released') return
  expireReads(call, () => core.options.clock.now(), core.options.limits.readIdleMs)
  const active = [...call.reads.values()].some(r => r.state.kind === 'reading')
  const pending =
    unresolved(tenant, id).length > 0 ||
    (call.state.custody.kind === 'acknowledged' &&
      call.dispatches.some(d => accountUndelivered(d.record))) ||
    call.dispatches.some(held)
  const wished = wantsWarmth(call.state, core.options.clock.now())
  const diagnostic =
    call.cleanupFailure ??
    (active
      ? 'active-read'
      : pending
        ? 'unresolved-write-or-receive'
        : wished
          ? 'warmth-wanted'
          : null)
  const cleanup = diagnostic === null ? 'released' : 'blocked'
  call.state = { ...call.state, custody: { ...call.state.custody, cleanup, diagnostic } }
  if (cleanup === 'released') releaseMaterial(call)
}

function warmthWish<P>(
  core: ModelCommandCore<P>,
  input: Parameters<ModelCommands<P>['releaseWarmth']>[0],
  method: 'keepWarm' | 'releaseWarmth',
  fields: Readonly<Record<string, unknown>>,
  warmth: CallState['warmth'],
): ReturnType<ModelCommands<P>['releaseWarmth']> {
  return core.runWrite(input, () =>
    core.write<void>({
      input,
      method,
      fields,
      check: call => authFailure(core.authorize(input, 'handoff', call, input.call)),
      apply: draft => {
        const call = draft.call
        if (!call) return { failure: invalid('call', 'not-found') }
        const { warmth: _taken, ...rest } = call.state
        call.state = warmth === undefined ? rest : { ...rest, warmth }
        if (warmth === undefined) cleanUp(core, draft.tenant, call, input.call)
        bump(call)
        return { ok: { value: undefined, receipt: { kind: 'warmth' } } }
      },
      replay: () => ({ ok: undefined }),
    }),
  )
}

function endKeepAlive<P>(
  core: ModelCommandCore<P>,
  input: Parameters<ModelCommands<P>['endKeepAlive']>[0],
  bound: BoundCommandAccess<P> | undefined,
): ReturnType<ModelCommands<P>['endKeepAlive']> {
  const { instance, generation, dispatch: id } = input
  return core.runWrite(input, () =>
    core.write<void>({
      input,
      method: 'endKeepAlive',
      fields: { instance, generation, dispatch: id },
      check: call => core.execution(input, call, bound),
      apply: draft => {
        const call = draft.call
        if (!call) return { failure: invalid('call', 'not-found') }
        const dispatch = dispatchOf(call, id)
        if ('kind' in dispatch) return { failure: dispatch }
        if (dispatch.record.keepAlive !== true)
          return { failure: invalid('dispatch', 'not-keep-alive') }
        if (dispatch.record.terminal === null) {
          loseKeepAlive(call, dispatch)
          bump(call)
        }
        const { revision } = call.state
        return { ok: { value: undefined, receipt: { kind: 'revision', revision } } }
      },
      replay: () => ({ ok: undefined }),
    }),
  )
}

export function custodyCommands<P>(
  core: ModelCommandCore<P>,
  bound?: BoundCommandAccess<P>,
): Pick<
  ModelCommands<P>,
  | 'abandon'
  | 'advanceCleanup'
  | 'confirmAccount'
  | 'loadOrigin'
  | 'keepWarm'
  | 'releaseWarmth'
  | 'endKeepAlive'
> {
  return {
    endKeepAlive: input => endKeepAlive(core, input, bound),
    keepWarm: input =>
      parseInstant(input.until).ok
        ? warmthWish(core, input, 'keepWarm', { until: input.until }, { until: input.until })
        : Promise.resolve({ failure: invalid('until', 'instant') }),
    releaseWarmth: input => warmthWish(core, input, 'releaseWarmth', {}, undefined),
    loadOrigin: input =>
      core.runRead(input, () => core.read(input, 'recovery', call => ({ ok: originOf(call) }))),
    confirmAccount: input =>
      core.runWrite(input, () =>
        core.write<Revision>({
          input,
          method: 'confirmAccount',
          fields: { dispatch: input.dispatch, revision: input.revision, closure: input.closure },
          check: call => authFailure(core.authorize(input, 'handoff', call, input.call)),
          apply: draft => {
            const call = draft.call
            if (!call) return { failure: invalid('call', 'not-found') }
            const dispatch = call.dispatches.find(item => item.record.dispatch === input.dispatch)
            if (!dispatch) return { failure: invalid('dispatch', 'not-found') }
            const account = dispatch.record.account
            if (account?.receipt !== 'late') return { failure: invalid('account', 'not-late') }
            if (!closes(input.closure))
              return { failure: invalid('closure', 'not-saved-or-refused') }
            if (
              !/^[1-9][0-9]*$/.test(input.revision) ||
              BigInt(input.revision) > BigInt(account.revision)
            )
              return { failure: invalid('revision', 'not-recorded') }
            const known = dispatch.record.lateDelivered
            if (known === undefined || BigInt(known) < BigInt(input.revision))
              dispatch.record = { ...dispatch.record, lateDelivered: input.revision }
            const revision = bump(call)
            return { ok: { value: revision, receipt: { kind: 'revision', revision } } }
          },
          replay: (_call, b) =>
            b.receipt.kind === 'revision' ? { ok: b.receipt.revision } : missingReceipt(),
        }),
      ),
    abandon: input =>
      core.runWrite(input, () =>
        core.write<AbandonReceipt>({
          input,
          method: 'abandon',
          fields: { result: input.result, basis: input.basis },
          check: call => authFailure(core.authorize(input, 'handoff', call, input.call)),
          apply: draft => {
            const call = draft.call
            if (!call) return { failure: invalid('call', 'not-found') }
            if ('failure' in decodeResultVersion(input.result))
              return { failure: invalid('result', 'identity') }
            if (call.state.phase !== 'settled') return { failure: { kind: 'not-settled' } }
            if (call.state.settlement.version !== input.result)
              return { failure: invalid('result', 'not-original') }
            const refused = basisFailure(input.basis)
            if (refused) return { failure: refused }
            if (call.state.custody.kind === 'acknowledged')
              return { failure: invalid('custody', 'acknowledged') }
            const custody =
              call.state.custody.kind === 'abandoned'
                ? call.state.custody
                : abandonment(input, bump(call))
            call.state = { ...call.state, custody }
            const value = {
              call: input.call,
              result: input.result,
              custody: structuredClone(custody),
            }
            return { ok: { value, receipt: { kind: 'abandon' } } }
          },
          replay: call =>
            call?.state.phase === 'settled' && call.state.custody.kind === 'abandoned'
              ? {
                  ok: {
                    call: call.state.call,
                    result: call.state.settlement.version,
                    custody: structuredClone(call.state.custody),
                  },
                }
              : missingReceipt(),
        }),
      ),
    advanceCleanup: input =>
      core.runWrite(input, () =>
        core.write<CustodyState>({
          input,
          method: 'advanceCleanup',
          fields: { instance: input.instance, generation: input.generation },
          check: call => core.execution(input, call, bound),
          apply: draft => {
            const call = draft.call
            if (!call) return { failure: invalid('call', 'not-found') }
            if (call.state.custody.kind === 'producer')
              return { failure: invalid('custody', 'not-acknowledged') }
            if (call.state.custody.cleanup === 'released')
              return {
                ok: { value: structuredClone(call.state.custody), receipt: { kind: 'cleanup' } },
              }
            cleanUp(core, draft.tenant, call, input.call)
            bump(call)
            return {
              ok: { value: structuredClone(call.state.custody), receipt: { kind: 'cleanup' } },
            }
          },
          replay: call => (call ? { ok: structuredClone(call.state.custody) } : missingReceipt()),
        }),
      ),
  }
}
