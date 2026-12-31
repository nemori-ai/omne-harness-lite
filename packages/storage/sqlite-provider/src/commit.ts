import {
  inputDigestV2,
  inputDigestV2Written,
  type CommitOptions,
  type CommitRejectReason,
  type CommitRequestV2,
  type CommitResultV2,
  type JsonValue,
  type SqlIdentity,
  type SqlStorage,
} from '@omne-harness/sql-contract'
import { type Core, identityKey, sameScope } from './core.ts'
import type { ReadyDomain } from './domains.ts'
import type { Notices } from './notices.ts'
import {
  decodeIdentity,
  decodeReleases,
  decodeShare,
  isDigest,
  isName,
  refusedText,
} from './fields.ts'
import { canonicalJson, isStrictJson, jsonShape, utf8Length, writeJson } from './json.ts'
import type { CommitReply } from './worker/protocol.ts'
import type { Acquired, Granted } from './waiting.ts'
import { observeReply, WorkerExited } from './writer-client.ts'

const WITHDRAWN_DIAGNOSTIC = {
  aborted: 'withdrawn_before_start',
  expired: 'barrier_wait_expired',
} as const

type Judged =
  | Readonly<{ kind: 'rejected'; reason: CommitRejectReason; measured?: string }>
  | Readonly<{
      kind: 'accepted'
      identity: SqlIdentity
      share: string
      requestBytes: number
      commandBytes: readonly number[]
      inputDigest: string
    }>

type CommandLimit = 'maxJsonDepth' | 'maxCommandsPerCommit' | 'maxCommandBytes' | 'maxRequestBytes'

function firstOf<T, R>(items: readonly T[], judge: (item: T) => R | null): R | null {
  for (const item of items) {
    const found = judge(item)
    if (found !== null) return found
  }
  return null
}

function commandsValid(commands: unknown): commands is CommitRequestV2['commands'] {
  return (
    Array.isArray(commands) &&
    commands.length > 0 &&
    commands.every(
      (command: unknown) =>
        typeof command === 'object' &&
        command !== null &&
        isName((command as { participant?: unknown }).participant) &&
        typeof (command as { facts?: unknown }).facts === 'object' &&
        (command as { facts?: unknown }).facts !== null &&
        !Array.isArray((command as { facts?: unknown }).facts),
    )
  )
}

// The facts are already judged strict JSON: what stands beside them is judged here, and the text is written once.
function commandText(command: CommitRequestV2['commands'][number]): string {
  canonicalJson({ ...command, facts: null })
  return writeJson(command as unknown as JsonValue)
}

// The text of a command with no member beside participant and facts is the one its input digest takes.
const onlyParticipantAndFacts = (command: object): boolean => Object.keys(command).length === 2

function wholeBytes(input: CommitRequestV2, commands: readonly number[]): number {
  const around = utf8Length(canonicalJson({ ...input, commands: [] }))
  return commands.reduce((sum, each) => sum + each, around) + Math.max(0, commands.length - 1)
}

const outsideDomain = (releases: readonly SqlIdentity[], identity: SqlIdentity): boolean =>
  releases.some(
    item =>
      !sameScope(item.scope, identity.scope) ||
      item.transactionDomain !== identity.transactionDomain,
  )

function judge(
  core: Core,
  input: CommitRequestV2,
  signal: AbortSignal | undefined,
  share: string | null,
): Judged {
  const { config } = core
  const rejected = (reason: CommitRejectReason): Judged => ({ kind: 'rejected', reason })
  if (core.lifecycle.closing) return rejected('closing')
  if (signal?.aborted === true) return rejected('cancelled')
  const decoded = decodeIdentity((input as Partial<CommitRequestV2> | null)?.identity)
  const commands: unknown = input?.commands
  const releases = decodeReleases(input?.releases)
  if (
    share === null ||
    decoded.fields === null ||
    !isName(input.combinationVersion) ||
    !isDigest(input.manifestDigest) ||
    !commandsValid(commands) ||
    releases === null
  )
    return rejected('field_missing')
  if (decoded.protocol !== '2' || decoded.identity === null) return rejected('unsupported_protocol')
  const { identity } = decoded
  if (outsideDomain(releases, identity)) return rejected('release_outside_domain')
  if (new Set(commands.map(command => command.participant)).size !== commands.length)
    return rejected('participant_repeated')
  if (!commands.every(command => isStrictJson(command.facts))) return rejected('facts_not_json')
  const over = (limit: CommandLimit, measured: number, participant?: string): Judged | null =>
    measured <= config[limit]
      ? null
      : {
          kind: 'rejected',
          reason: 'command_limit',
          measured: `${limit} ${String(measured)} > ${String(config[limit])}${participant === undefined ? '' : ` (participant ${participant})`}`,
        }
  const bytes: number[] = []
  const texts: string[] = []
  const limited =
    firstOf(commands, item =>
      over('maxJsonDepth', jsonShape(item.facts).depth, item.participant),
    ) ??
    over('maxCommandsPerCommit', commands.length) ??
    firstOf(commands, item => {
      const text = commandText(item)
      const measured = utf8Length(text)
      texts.push(text)
      bytes.push(measured)
      return over('maxCommandBytes', measured, item.participant)
    })
  if (limited !== null) return limited
  const requestBytes = wholeBytes(input, bytes)
  const whole = over('maxRequestBytes', requestBytes)
  if (whole !== null) return whole
  return {
    kind: 'accepted',
    identity,
    share,
    requestBytes,
    commandBytes: bytes,
    inputDigest: commands.every(onlyParticipantAndFacts)
      ? inputDigestV2Written(input, texts)
      : inputDigestV2(input),
  }
}

const tally =
  (core: Core, input: CommitRequestV2, identity: SqlIdentity | null) =>
  (
    result: CommitResultV2,
    bytes: number,
    commandBytes: readonly number[] = [],
    staged: boolean = false,
  ): CommitResultV2 => {
    const commands = (input as Partial<CommitRequestV2> | null)?.commands
    core.readings.commit(
      identity?.transactionDomain ?? '',
      Array.isArray(commands)
        ? commands.map((command, at) => ({
            participant: String(command.participant),
            bytes: commandBytes[at] ?? 0,
          }))
        : [],
      bytes,
      result,
      staged,
    )
    return result
  }

type Mark = { staged: boolean; writers?: readonly string[] | undefined }

type Answering = Readonly<{
  identity: SqlIdentity
  mark: Mark
  reject(reason: CommitRejectReason): CommitResultV2
  unknown(text: string): CommitResultV2
}>

// What the writer said of the operation, and what the kept reads of the domain have to forget for it.
function answered(
  core: Core,
  ready: ReadyDomain,
  reply: CommitReply,
  by: Answering,
): CommitResultV2 {
  switch (reply.kind) {
    case 'receipt':
      by.mark.staged = reply.staged === true
      by.mark.writers = reply.writers
      core.memo.wrote(ready, reply.wrote ?? [])
      return { ...reply.receipt, recalled: reply.recalled }
    case 'conflict':
      return { kind: 'identity_conflict', identity: by.identity, existing: reply.existing }
    case 'rejected':
      return by.reject(reply.reason)
    case 'unknown':
      core.memo.doubt(ready)
      return by.unknown(reply.diagnostic)
    case 'quarantine':
      core.domains.quarantine(ready, reply.diagnostic)
      return by.reject('domain_quarantined')
    case 'withdrawn':
      return by.unknown('withdrawn_before_start')
    default:
      return by.unknown('provider_error')
  }
}

const overOf = ({ reason, measured }: Judged & { kind: 'rejected' }): string | undefined =>
  measured === undefined ? undefined : `${reason}: ${measured}`

export function createCommit(core: Core, notices?: Notices): SqlStorage['commit'] {
  return (input: CommitRequestV2, options?: CommitOptions): Promise<CommitResultV2> => {
    const signal = options?.signal
    const decoded = decodeIdentity((input as Partial<CommitRequestV2> | null)?.identity)
    const rejection = (
      reason: CommitRejectReason,
      identity: SqlIdentity | null,
      said = refusedText(reason),
    ): CommitResultV2 =>
      ({
        kind: 'rejected_before_accept',
        identity,
        reason,
        diagnostic: core.diagnostic(said),
      }) as CommitResultV2
    const counted = tally(core, input, decoded.identity)
    const judged = judge(core, input, signal, decodeShare(options))
    if (judged.kind === 'rejected')
      return Promise.resolve(counted(rejection(judged.reason, decoded.identity, overOf(judged)), 0))
    const { identity, requestBytes, commandBytes, inputDigest } = judged
    const key = identityKey(identity)
    core.pending.add(key)
    const mark: Mark = { staged: false }
    const answer = (acquired: Acquired): Promise<CommitResultV2> => {
      if (acquired.kind === 'granted')
        return admitted(acquired, { input, identity, inputDigest, key, signal, rejection, mark })
      core.pending.remove(key)
      return Promise.resolve(rejection(WAIT_REFUSAL[acquired.kind], identity))
    }
    const flow = { domain: identity.transactionDomain, share: judged.share }
    const acquired = core.admission.reserveWrite(flow, requestBytes, signal)
    const settled = acquired instanceof Promise ? acquired.then(answer) : answer(acquired)
    return settled.then(result => {
      if (result.kind === 'committed')
        notices?.publish(
          { scope: identity.scope, transactionDomain: identity.transactionDomain },
          options?.origin,
          mark.writers,
        )
      return counted(result, requestBytes, commandBytes, mark.staged)
    })
  }

  function admitted(grant: Granted, sent: Sent): Promise<CommitResultV2> {
    const { input, identity, inputDigest, key, signal, rejection, mark } = sent
    const unknown = (text: string): CommitResultV2 => ({
      kind: 'unknown',
      identity,
      diagnostic: core.diagnostic(text),
    })
    const reject = (reason: CommitRejectReason, said?: string): CommitResultV2 =>
      rejection(reason, identity, said)

    return new Promise<CommitResultV2>(resolve => {
      let settled = false
      let detached = false
      const withdraw = new AbortController()
      const settle = (result: CommitResultV2): void => {
        if (settled) return
        settled = true
        signal?.removeEventListener('abort', onAbort)
        resolve(result)
      }
      const onAbort = (): void => {
        detached = true
        withdraw.abort()
        settle(unknown('observer_detached'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      // Granted after a wait: the signal may have aborted between the grant and here (SPEC 7.1 item 3).
      if (signal?.aborted === true) onAbort()
      const unhold = core.domains.hold(identity.transactionDomain)
      const leave = core.inFlight.add({
        domain: identity.transactionDomain,
        identity,
        expire: () => settle(unknown('close_deadline')),
      })

      const dispatch = async (): Promise<CommitResultV2> => {
        let ready = core.domains.peekReady(identity.transactionDomain)
        if (ready === null) {
          const outcome = await core.domains.ensure(identity.transactionDomain, null)
          if (outcome.kind === 'closing' || core.lifecycle.closing || detached)
            return unknown('withdrawn_before_start')
          if (outcome.kind === 'absent') return reject('combination_unregistered')
          if (outcome.kind === 'quarantined') return reject('domain_quarantined')
          if (outcome.kind === 'failed') return reject('domain_unavailable', outcome.diagnostic)
          if (outcome.kind === 'unknown') return unknown(outcome.diagnostic)
          ready = outcome.entry
        }
        if (!sameScope(ready.scope, identity.scope)) return reject('combination_unregistered')
        if (ready.wal.state === 'write-stopped') return reject('domain_unavailable')
        // A system commit rests on facts other owners answered; none of them may have been lost.
        if (ready.scope.kind === 'system' && core.durability.anyBroken() !== null)
          return reject('domain_quarantined')
        let reply: CommitReply
        const admission = await core.barrier.enterWrite(identity.transactionDomain, {
          signal: withdraw.signal,
          timeoutMs: core.config.lockWaitMs,
        })
        if (admission.kind === 'withdrawn') return unknown(WITHDRAWN_DIAGNOSTIC[admission.cause])
        if (core.lifecycle.closing) {
          admission.release()
          return unknown('withdrawn_before_start')
        }
        try {
          reply = await observeReply(
            () =>
              ready.client.request<CommitReply>({ kind: 'commit', request: input, inputDigest }),
            core.replyObservationMs,
            () => settle(unknown('reply_wait_expired')),
          )
        } catch (error) {
          core.memo.doubt(ready)
          return unknown(error instanceof WorkerExited ? 'worker_exited' : 'provider_error')
        } finally {
          admission.release()
        }
        return answered(core, ready, reply, { identity, mark, reject, unknown })
      }

      const finish = (): void => {
        unhold()
        leave()
        grant.release()
        core.pending.remove(key)
      }
      dispatch().then(
        result => {
          finish()
          settle(result)
        },
        () => {
          finish()
          settle(unknown('provider_error'))
        },
      )
    })
  }
}

type Sent = Readonly<{
  input: CommitRequestV2
  identity: SqlIdentity
  inputDigest: string
  key: string
  signal: AbortSignal | undefined
  rejection: (
    reason: CommitRejectReason,
    identity: SqlIdentity | null,
    said?: string,
  ) => CommitResultV2
  /** Set when the writer answered that the operation joined its write set. */
  mark: Mark
}>

const WAIT_REFUSAL = {
  full: 'queue_full',
  expired: 'queue_full',
  aborted: 'cancelled',
  closing: 'closing',
} as const satisfies Record<Exclude<Acquired['kind'], 'granted'>, CommitRejectReason>
