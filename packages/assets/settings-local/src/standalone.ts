import {
  sourceWriteCommands,
  sourceWriteManyCommands,
  sourceTargetProvisionManyBindings,
  sourceTargetWriteBinding,
} from './source-write.ts'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import {
  readAnswer,
  type CommitResultV2,
  type QueryResultV2,
  type FactCommandV2,
} from '@omne-harness/sql-contract'
import { digest, json, equal, withinBudget } from './encoding.ts'
import { domainSchema, failureSchema } from './schema.ts'
import { refusedWrite, storeUnavailable } from './storage-answers.ts'
import {
  StandaloneMutationSchema,
  StandaloneProvisionManySchema,
  StandaloneProvisionOutcomeSchema,
  STANDALONE_PARTICIPANT,
  STANDALONE_PROJECTION,
  type StandaloneMutation,
  type StandaloneTargetRecord,
} from './standalone-schema.ts'
import type { SettingsSqlTerminalOptions } from './terminal-schema.ts'
import type { SettingsProjectionBinding } from './projection.ts'
import type {
  SettingsCommitResult,
  SettingsOperationResult,
  SettingsFailure,
  SettingsTarget,
} from '@omne-harness/settings'
import { SettingsTargetSchema, createChangeSignal } from '@omne-harness/settings'
import { isIndependentTargetInDomain } from './standalone-records.ts'
import {
  STANDALONE_LIST,
  STANDALONE_READ,
  StandaloneOpenTargetsSchema,
  StandaloneTargetReadResultSchema,
  type StandaloneOpenTargets,
  type StandaloneTargetReadResult,
} from './standalone-read-schema.ts'
export type StandaloneProvisionItem = Readonly<{
  record: StandaloneTargetRecord
  allowUpdate?: boolean
  versionOfMeaning?: true
}>
export type StandaloneProvisionItemOutcome = Readonly<{
  target: SettingsTarget
  status: 'ready' | 'inactive'
  revision: number
}>
export type StandaloneProvisionManyResult =
  | Readonly<{
      kind: 'committed'
      operationId: string
      changed: boolean
      items: readonly StandaloneProvisionItemOutcome[]
    }>
  | SettingsFailure
  | Readonly<{ kind: 'unknown'; operationId: string }>

export function standaloneSettingsProjectionCommand(
  binding: SettingsProjectionBinding,
): FactCommandV2 {
  return { participant: STANDALONE_PROJECTION, facts: { kind: 'capture', binding: json(binding) } }
}
/** `within`: a view that names no target takes only these, and leaves out one that is there no more. */
export type StandaloneCaptureScope = Readonly<{ within?: readonly SettingsTarget[] }>
export function standaloneSettingsPublicationCommand(
  binding: SettingsProjectionBinding,
  { within }: StandaloneCaptureScope = {},
): FactCommandV2 {
  return {
    participant: STANDALONE_PROJECTION,
    facts: {
      kind: 'capturePublication',
      binding: json(binding),
      ...(within === undefined ? {} : { within: json(within) }),
    },
  }
}
type OwnerStore = Readonly<{
  domain: z.infer<typeof domainSchema>
  storage: SettingsSqlTerminalOptions['storage']
  combinationVersion: string
  manifestDigest: string
}>

function provisionManyRequest(
  options: OwnerStore,
  input: unknown,
):
  | { kind: 'command'; command: ReturnType<typeof StandaloneProvisionManySchema.parse> }
  | { kind: 'failure'; failure: SettingsFailure } {
  if (!withinBudget(input))
    return { kind: 'failure', failure: { kind: 'rejected', reason: 'limit_exceeded' } }
  const parsed = StandaloneProvisionManySchema.safeParse({
    ...(input as object),
    kind: 'provisionMany',
  })
  if (!parsed.success)
    return { kind: 'failure', failure: { kind: 'rejected', reason: 'invalid_input' } }
  return { kind: 'command', command: parsed.data }
}

const provisionedSchema = z.strictObject({
  kind: z.literal('changed'),
  items: z
    .array(StandaloneProvisionOutcomeSchema.extend({ changed: z.boolean() }))
    .min(1)
    .max(128),
})
function provisionedItems(value: CommitResultV2 | QueryResultV2) {
  if (value.kind !== 'committed') return undefined
  const response = provisionedSchema.safeParse(
    value.responses.find(r => r.participant === STANDALONE_PARTICIPANT)?.reply.response,
  )
  return response.success ? response.data.items : undefined
}

function commitProvisionMany(
  options: OwnerStore,
  identity: (operationId: string) => ReturnType<typeof ownerIdentity>,
  batchResult: (
    value: CommitResultV2 | QueryResultV2,
    operationId: string,
  ) => StandaloneProvisionManyResult,
  changes: ReturnType<typeof createChangeSignal<SettingsTarget>>,
  command: ReturnType<typeof StandaloneProvisionManySchema.parse>,
): Promise<StandaloneProvisionManyResult> {
  const bindings = sourceTargetProvisionManyBindings(options.domain, command)
  return options.storage
    .commit({
      identity: identity(command.operationId),
      combinationVersion: options.combinationVersion,
      manifestDigest: options.manifestDigest,
      commands: [
        ...sourceWriteManyCommands(bindings),
        {
          participant: STANDALONE_PARTICIPANT,
          facts: {
            kind: 'provisionMany',
            domain: json(options.domain),
            command: json(command),
          },
        },
      ],
    })
    .then(r => {
      const committed = batchResult(r, command.operationId)
      if (committed.kind === 'committed')
        for (const item of provisionedItems(r) ?? [])
          if (item.changed) changes.emit({ domain: item.target, revision: item.revision })
      return committed
    })
    .catch((): StandaloneProvisionManyResult => ({
      kind: 'unknown',
      operationId: command.operationId,
    }))
}

function ownerIdentity(options: OwnerStore, operationId: string) {
  return {
    ...options.domain,
    operation: 'settings.target',
    protocolVersion: '2' as const,
    operationKey: digest(operationId),
  }
}

function readStandaloneTarget(
  options: OwnerStore,
  closed: boolean,
  active: Set<Promise<unknown>>,
  raw: SettingsTarget,
): Promise<StandaloneTargetReadResult> {
  const fail = (reason: SettingsFailure['reason']): StandaloneTargetReadResult => ({
    kind: 'rejected',
    reason,
  })
  if (closed) return Promise.resolve(fail('closing'))
  const target = SettingsTargetSchema.safeParse(raw)
  if (!target.success) return Promise.resolve(fail('invalid_input'))
  if (!isIndependentTargetInDomain(options.domain, target.data))
    return Promise.resolve(fail('forbidden'))
  const pending = Promise.resolve()
    .then(() =>
      options.storage.read({
        domain: options.domain,
        ...STANDALONE_READ,
        requestKey: randomUUID(),
        input: json({ domain: options.domain, target: target.data }),
      }),
    )
    .then((result): StandaloneTargetReadResult => {
      const answer = readAnswer(result)
      if (answer.kind !== 'read') return storeUnavailable(answer.said)
      const parsed = StandaloneTargetReadResultSchema.parse(answer.output)
      return parsed.kind === 'found' && !equal(parsed.projection.target, target.data)
        ? fail('unavailable')
        : parsed
    })
    .catch(() => fail('unavailable'))
  active.add(pending)
  void pending.then(() => active.delete(pending))
  return pending
}

function readOpenTargets(
  options: OwnerStore,
  active: Set<Promise<unknown>>,
  { scopeRef, after }: Readonly<{ scopeRef: string; after: string | null }>,
): Promise<StandaloneOpenTargets> {
  const pending = Promise.resolve()
    .then(() =>
      options.storage.read({
        domain: options.domain,
        ...STANDALONE_LIST,
        requestKey: randomUUID(),
        input: json({ domain: options.domain, scopeRef, after }),
      }),
    )
    .then((result): StandaloneOpenTargets => {
      const answer = readAnswer(result)
      return answer.kind === 'read'
        ? StandaloneOpenTargetsSchema.parse(answer.output)
        : storeUnavailable(answer.said)
    })
    .catch((): StandaloneOpenTargets => ({ kind: 'rejected', reason: 'unavailable' }))
  active.add(pending)
  void pending.then(() => active.delete(pending))
  return pending
}

export function createStandaloneSettingsOwner(input: SettingsSqlTerminalOptions) {
  const options = { ...input, domain: domainSchema.parse(input.domain) }
  const identity = (operationId: string) => ownerIdentity(options, operationId)
  function result(
    value: CommitResultV2 | QueryResultV2,
    operationId: string,
  ): SettingsCommitResult {
    if (!equal(value.identity, identity(operationId))) return { kind: 'unknown', operationId }
    if (value.kind === 'identity_conflict')
      return { kind: 'rejected', reason: 'operation_conflict' }
    if (value.kind === 'committed') {
      const response = z
        .strictObject({ kind: z.literal('changed'), revision: z.number().int().positive() })
        .safeParse(
          value.responses.find(r => r.participant === STANDALONE_PARTICIPANT)?.reply.response,
        )
      if (response.success)
        return { kind: 'committed', operationId, revision: response.data.revision, changed: true }
    }
    if (value.kind === 'rolled_back') {
      const response = value.responses.at(-1)?.reply
      if (response?.kind === 'conflict') {
        const failure = failureSchema.safeParse(response.basis)
        if (failure.success) return failure.data
      }
      return storeUnavailable('the change was rolled back')
    }
    if (value.kind === 'rejected_before_accept') return refusedWrite(value)
    return { kind: 'unknown', operationId }
  }
  function batchResult(
    value: CommitResultV2 | QueryResultV2,
    operationId: string,
  ): StandaloneProvisionManyResult {
    if (!equal(value.identity, identity(operationId))) return { kind: 'unknown', operationId }
    if (value.kind === 'identity_conflict')
      return { kind: 'rejected', reason: 'operation_conflict' }
    const provisioned = provisionedItems(value)
    if (provisioned !== undefined)
      return {
        kind: 'committed',
        operationId,
        changed: provisioned.some(item => item.changed),
        items: provisioned.map(({ changed: _changed, ...item }) => item),
      }
    if (value.kind === 'rolled_back') {
      const response = value.responses.at(-1)?.reply
      if (response?.kind === 'conflict') {
        const failure = failureSchema.safeParse(response.basis)
        if (failure.success) return failure.data
      }
      return storeUnavailable('the change was rolled back')
    }
    if (value.kind === 'rejected_before_accept') return refusedWrite(value)
    return { kind: 'unknown', operationId }
  }
  const active = new Set<Promise<unknown>>()
  let closing: Promise<void> | undefined
  const changes = createChangeSignal<SettingsTarget>()
  const announced = (target: SettingsTarget, committed: SettingsCommitResult) => {
    if (committed.kind === 'committed' && committed.changed)
      changes.emit({ domain: target, revision: committed.revision })
    return committed
  }
  return {
    changes: { subscribe: changes.subscribe },
    readTarget(raw: SettingsTarget): Promise<StandaloneTargetReadResult> {
      return readStandaloneTarget(options, closing !== undefined, active, raw)
    },
    /** One page of the targets of a tenant that are neither retired nor withdrawn. */
    openTargets(
      page: Readonly<{ scopeRef: string; after: string | null }>,
    ): Promise<StandaloneOpenTargets> {
      if (closing) return Promise.resolve({ kind: 'rejected', reason: 'closing' })
      return readOpenTargets(options, active, page)
    },
    mutate(raw: StandaloneMutation): Promise<SettingsCommitResult> {
      const reject = (reason: SettingsFailure['reason']) =>
        Promise.resolve({ kind: 'rejected' as const, reason })
      if (closing) return reject('closing')
      if (!withinBudget(raw)) return reject('limit_exceeded')
      const parsed = StandaloneMutationSchema.safeParse(raw)
      if (!parsed.success) return reject('invalid_input')
      const command = parsed.data
      const pending = options.storage
        .commit({
          identity: identity(command.operationId),
          combinationVersion: options.combinationVersion,
          manifestDigest: options.manifestDigest,
          commands: [
            ...sourceWriteCommands(sourceTargetWriteBinding(options.domain, command)),
            {
              participant: STANDALONE_PARTICIPANT,
              facts: { kind: 'mutate', domain: json(options.domain), command: json(command) },
            },
          ],
        })
        .then(r =>
          announced(
            command.kind === 'provision' ? command.record.target : command.target,
            result(r, command.operationId),
          ),
        )
        .catch((): SettingsCommitResult => ({ kind: 'unknown', operationId: command.operationId }))
      active.add(pending)
      void pending.then(() => active.delete(pending))
      return pending
    },
    provisionMany(
      input: Readonly<{ operationId: string; items: readonly StandaloneProvisionItem[] }>,
    ): Promise<StandaloneProvisionManyResult> {
      if (closing) return Promise.resolve({ kind: 'rejected', reason: 'closing' })
      const request = provisionManyRequest(options, input)
      if (request.kind === 'failure') return Promise.resolve(request.failure)
      const pending = commitProvisionMany(options, identity, batchResult, changes, request.command)
      active.add(pending)
      void pending.then(() => active.delete(pending))
      return pending
    },
    async getOperation(operationId: string): Promise<SettingsOperationResult> {
      if (closing) return { kind: 'rejected', reason: 'closing' }
      if (!StandaloneMutationSchema.options[0].shape.operationId.safeParse(operationId).success)
        return { kind: 'rejected', reason: 'invalid_input' }
      try {
        const found = await options.storage.query(identity(operationId))
        if (found.kind === 'not_committed' && equal(found.identity, identity(operationId)))
          return { kind: 'not_found' }
        return result(found, operationId)
      } catch {
        return { kind: 'unknown', operationId }
      }
    },
    close() {
      return (closing ??= Promise.allSettled(active).then(() => undefined))
    },
  }
}
export type { StandaloneMutation } from './standalone-schema.ts'
