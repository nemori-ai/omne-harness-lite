import type { z } from 'zod'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import {
  HitlCommandSchemas,
  RecoveryCommandSchemas,
  GetOperationSchema,
  HITL_COMMAND_MAX_BYTES,
  type HumanInterventionCommands,
  type RecoveryCommands,
  type HumanInterventionQueries,
  type RecoveryQueries,
  type CommandResult,
  type RecoveryCommandResult,
  type OperationRef,
  type HitlMethod,
  type RecoveryMethod,
  type HitlCommands,
  type Origin,
  type RecoveryWrites,
  type WaitRef,
} from '@omne-harness/human-intervention'
import type { FactCommandV2 } from '@omne-harness/sql-contract'
import { createIdentityQualifiedHitl, type IdentityHitlCommand } from './identity.ts'
import { createIndependentHitlQueryRuntime, type IndependentHitlQueryOptions } from './queries.ts'
import { CommandResultSchemas, RecoveryResultSchemas } from './operation-schema.ts'
import { canonical, digest } from './encoding.ts'
import { AskedAtSchema, SqlCommandSchema, type SqlCommand } from './request-schema.ts'
import { createIndependentRecoveryQueries } from './recovery-queries.ts'
import { IndependentCommandSchema } from './independent-schema.ts'

type Access = ActingForTenantPrincipal
type Application = HumanInterventionCommands<Access> &
  RecoveryCommands<Access> &
  HumanInterventionQueries<Access> &
  RecoveryQueries<Access>

const GUARD_REJECTED = { kind: 'conflict', reason: 'guard-rejected' } as const

export type HitlGuards = (origin: Origin) => readonly FactCommandV2[]
/** Whether the work a card came from still goes on, asked of its owner where that owner keeps its record apart from the cards. */
export type HitlOriginStanding = (origin: Origin) => Promise<'in-progress' | 'ended' | 'unknown'>
export type HitlApplicationOptions = IndependentHitlQueryOptions &
  Readonly<{
    guards: HitlGuards
    /** Given, a registration or a reply of a session's origin asks it first and commits with no guard of that session. */
    standing?: HitlOriginStanding
    /** Read once per registered batch; its answer is the moment the batch's cards show. */
    clock: Readonly<{ now(): string }>
  }>

type OriginGate =
  | Readonly<{ kind: 'commit'; guards: readonly FactCommandV2[] }>
  | Readonly<{ kind: 'ended' }>
  | Readonly<{ kind: 'unavailable'; reason: 'origin-standing-unknown' | 'session-guard-missing' }>

// A session's origin is asked of its owner where the assembly gives that question; otherwise its
// guard joins the commit, and an empty guard list does not mean the origin needs none.
async function gateOf(
  options: Pick<HitlApplicationOptions, 'guards' | 'standing'>,
  origin: Origin | undefined,
): Promise<OriginGate> {
  if (origin === undefined) return { kind: 'commit', guards: [] }
  if (options.standing !== undefined && origin.sessionRef !== undefined) {
    const standing = await options.standing(origin).catch(() => 'unknown' as const)
    if (standing === 'unknown') return { kind: 'unavailable', reason: 'origin-standing-unknown' }
    return standing === 'ended' ? { kind: 'ended' } : { kind: 'commit', guards: [] }
  }
  const guards = options.guards(origin)
  return origin.sessionRef !== undefined && guards.length === 0
    ? { kind: 'unavailable', reason: 'session-guard-missing' }
    : { kind: 'commit', guards }
}

// The moment only helps a person read the card, so a clock that cannot answer leaves it out.
function requestOf(
  input: SqlCommand,
  waitRef: WaitRef,
  clock: HitlApplicationOptions['clock'],
): IdentityHitlCommand {
  const request = { kind: 'request', input, waitRef } as const
  if (input.method !== 'registerRequest') return request
  try {
    const read = AskedAtSchema.safeParse(clock.now())
    return read.success ? { ...request, askedAt: read.data } : request
  } catch {
    return request
  }
}

async function endedAnswer<M extends HitlMethod>(
  identity: ReturnType<typeof createIdentityQualifiedHitl>,
  access: Access,
  method: M,
  command: SqlCommand,
  operationRef: OperationRef,
  closedAnswer: (
    access: Access,
    reply: HitlCommands['submitReply'],
    operationRef: OperationRef,
  ) => Promise<CommandResult<M> | undefined>,
): Promise<CommandResult<M>> {
  const prior = await identity.inspect(access, { operationRef, inputDigest: digest(command) })
  if (prior.kind === 'committed') {
    const recalled = CommandResultSchemas[method].safeParse(prior.result)
    if (recalled.success) return recalled.data
  }
  const rejected = CommandResultSchemas[method].parse({ ...GUARD_REJECTED, operationRef })
  return command.method === 'submitReply'
    ? ((await closedAnswer(access, command.command, operationRef)) ?? rejected)
    : rejected
}

export function createIndependentHitlApplication(
  options: HitlApplicationOptions,
): Application & { close(): Promise<void> } {
  const identity = createIdentityQualifiedHitl(options)
  const queries = createIndependentHitlQueryRuntime(options)
  const recovery = createIndependentRecoveryQueries(options, identity)
  const active = new Set<Promise<unknown>>()
  let closing = false,
    closed: Promise<void> | undefined
  function run<T>(work: () => Promise<T>, failure: T): Promise<T> {
    if (closing) return Promise.resolve(failure)
    const pending = Promise.resolve()
      .then(work)
      .catch(() => failure)
    active.add(pending)
    void pending.finally(() => active.delete(pending))
    return pending
  }
  const unavailable = { kind: 'unavailable', reason: 'application-unavailable' } as const
  const route = async (access: Access, input: SqlCommand) => {
    switch (input.method) {
      case 'registerRequest':
        return {
          kind: 'routed',
          wait: input.command.origin.wait,
          origin: input.command.origin,
        } as const
      case 'invalidateWait':
        return { kind: 'routed', wait: input.command.waitRef } as const
      case 'acknowledgeDelivery':
        return { kind: 'routed', wait: input.command.consumerReceipt.wait } as const
      case 'submitReply':
        return queries.route(access, input.command.cardRef.request)
    }
  }
  async function execute<T>(
    access: Access,
    command: IdentityHitlCommand,
    schema: z.ZodType<T>,
    operationRef: OperationRef,
    guards: readonly FactCommandV2[] = [],
  ): Promise<T> {
    const result = await identity.execute(access, command, guards)
    const parsed = schema.safeParse('operationRef' in result ? result : { ...result, operationRef })
    return parsed.success ? parsed.data : schema.parse({ kind: 'unknown', operationRef })
  }
  const guardRejected = (answer: { kind: string; reason?: unknown }): boolean =>
    answer.kind === 'conflict' && answer.reason === 'guard-rejected'
  async function closedCardAnswer<M extends HitlMethod>(
    access: Access,
    reply: HitlCommands['submitReply'],
    operationRef: OperationRef,
  ): Promise<CommandResult<M> | undefined> {
    const read = await queries.getCard(access, { protocol: reply.protocol, cardRef: reply.cardRef })
    if (read.kind !== 'found') return undefined
    const { card } = read.item
    const closed =
      card.kind === 'invalidated'
        ? { kind: 'invalidated', reason: card.reason, operationRef }
        : card.kind === 'decided'
          ? { kind: 'already-decided', decision: card.decision, operationRef }
          : undefined
    const parsed = CommandResultSchemas.submitReply.safeParse(closed)
    return parsed.success ? (parsed.data as CommandResult<M>) : undefined
  }
  function write<M extends HitlMethod>(
    access: Access,
    method: M,
    input: HitlCommands[M],
  ): Promise<CommandResult<M>> {
    const operationRef = input.operation
    return run(
      async (): Promise<CommandResult<M>> => {
        const parsed = HitlCommandSchemas[method].safeParse(input)
        if (!parsed.success) return { kind: 'invalid-input', reason: 'command', operationRef }
        if (Buffer.byteLength(canonical(parsed.data), 'utf8') > HITL_COMMAND_MAX_BYTES)
          return {
            kind: 'limited',
            resource: 'command-bytes',
            limit: HITL_COMMAND_MAX_BYTES,
            operationRef,
          }
        const command = SqlCommandSchema.parse({ method, command: parsed.data })
        const routed = await route(access, command)
        if (routed.kind !== 'routed') return { ...routed, operationRef }
        const gate = await gateOf(options, 'origin' in routed ? routed.origin : undefined)
        if (gate.kind === 'unavailable') return { ...gate, operationRef }
        if (gate.kind === 'ended')
          return endedAnswer(identity, access, method, command, operationRef, closedCardAnswer)
        const answer = await execute(
          access,
          requestOf(command, routed.wait, options.clock),
          CommandResultSchemas[method],
          operationRef,
          gate.guards,
        )
        return command.method === 'submitReply' && guardRejected(answer)
          ? ((await closedCardAnswer(access, command.command, operationRef)) ?? answer)
          : answer
      },
      { ...unavailable, operationRef },
    )
  }
  function recover<M extends RecoveryMethod>(
    access: Access,
    method: M,
    input: RecoveryWrites[M],
  ): Promise<RecoveryCommandResult<M>> {
    const operationRef = input.operation
    return run(
      async (): Promise<RecoveryCommandResult<M>> => {
        const parsed = RecoveryCommandSchemas[method].safeParse(input)
        if (!parsed.success) return { kind: 'invalid-input', reason: 'command', operationRef }
        const command = IndependentCommandSchema.parse({
          kind: method === 'bindReceiver' ? 'bind' : 'consume',
          command: parsed.data,
        })
        if (command.kind !== 'bind' && command.kind !== 'consume')
          return { kind: 'invalid-input', reason: 'command', operationRef }
        return execute(access, command, RecoveryResultSchemas[method], operationRef)
      },
      { ...unavailable, operationRef },
    )
  }
  async function inspect(
    access: Access,
    input: Parameters<HumanInterventionQueries<Access>['getOperation']>[1],
  ) {
    const parsed = GetOperationSchema.safeParse(input)
    if (!parsed.success) return { kind: 'invalid-input', reason: 'query' } as const
    const result = await identity.inspect(access, {
      operationRef: parsed.data.operationRef,
      inputDigest: parsed.data.inputDigest,
    })
    const current = await identity.qualify(access)
    return current.kind === 'qualified' ? result : current
  }
  const application: Application = {
    registerRequest: (access, command) => write(access, 'registerRequest', command),
    submitReply: (access, command) => write(access, 'submitReply', command),
    invalidateWait: (access, command) => write(access, 'invalidateWait', command),
    acknowledgeDelivery: (access, command) => write(access, 'acknowledgeDelivery', command),
    bindReceiver: (access, command) => recover(access, 'bindReceiver', command),
    consumeDecision: (access, command) => recover(access, 'consumeDecision', command),
    getRequest: (access, query) => run(() => queries.getRequest(access, query), unavailable),
    getCard: (access, query) => run(() => queries.getCard(access, query), unavailable),
    listPool: (access, query) => run(() => queries.listPool(access, query), unavailable),
    listDeliveries: (access, query) =>
      run(() => recovery.listDeliveries(access, query), unavailable),
    getWait: (access, query) => run(() => recovery.getWait(access, query), unavailable),
    readInbox: (access, query) => run(() => recovery.readInbox(access, query), unavailable),
    getOperation(access, query) {
      return run(async () => {
        const result = await inspect(access, query)
        if (result.kind !== 'committed') return result
        switch (result.method) {
          case 'registerRequest':
          case 'submitReply':
          case 'invalidateWait':
          case 'acknowledgeDelivery':
            return result
          default:
            return {
              kind: 'conflict',
              operationRef: query.operationRef,
              reason: 'operation-method',
            }
        }
      }, unavailable)
    },
    getRecoveryOperation(access, query) {
      return run(async () => {
        const result = await inspect(access, query)
        if (result.kind !== 'committed') return result
        switch (result.method) {
          case 'bindReceiver':
          case 'consumeDecision':
            return result
          default:
            return {
              kind: 'conflict',
              operationRef: query.operationRef,
              reason: 'operation-method',
            }
        }
      }, unavailable)
    },
  }
  return {
    ...application,
    close() {
      closing = true
      return (closed ??= Promise.allSettled(active).then(async () => {
        await queries.close()
        await identity.close()
      }))
    },
  }
}
