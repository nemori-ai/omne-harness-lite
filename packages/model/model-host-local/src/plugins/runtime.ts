import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  decodeModelOperationId,
  encodeModelInvocationRef,
  type Access,
  type ConsumerRef,
  type CustodyState,
  type DispatchId,
  type ModelCallId,
  type ModelDelivery,
  type ModelDeliveryFailure,
  type ModelFailure,
  type ModelInvocationRef,
  type ModelOperationId,
  type ModelResultReceiver,
  type ModelRuntime,
  type ModelSavedReceipt,
  type Reply,
  type ResultPart,
} from '@omne-harness/model-contract'
import type {
  ExecutionRef,
  ModelDriveInput,
  ModelClock,
  ModelCommands,
  ModelHostAuthority,
  ModelSendBoundary,
} from '@omne-harness/model-contract/provider'
import { wantsWarmth, type LiveEventPort } from '@omne-harness/model'
import {
  ModelRuntimeService,
  createModelResultReceiverTable,
  type ModelResultReceiverTable,
} from '@omne-harness/model-cordis-contract/cordis'
import { wakingCommands } from './delegated-commands.ts'
import { createPushAgain } from './push-again.ts'
import { checkedLimits, type ResultPushLimits } from './push-limits.ts'
import { closureOf, createCustodyEnd, savedResultOf } from './push-custody.ts'
import { createCostLookups } from './cost-lookups.ts'
import { createLateAccounts, pendingOf } from './late-accounts.ts'
import { createLateProducts, type ProductsDelivery } from './late-products.ts'
import {
  answerOf,
  askedOf,
  awaitsReceiver,
  custodyEnded,
  definite,
  due,
  frozen,
  laterRevision,
  refusalOf,
  unfinished,
} from './push-values.ts'
import { whenEmpty } from './idle.ts'
import { createLiveEvents } from './live-events.ts'
import { createStartScan } from './start-scan.ts'

const DEPENDENCY = 'model-result-push'

type Target = Readonly<{ tenant: TenantId; call: ModelCallId }>
type ResultDelivery = Extract<ModelDelivery, { kind: 'result' }>
type AccountDelivery = Extract<ModelDelivery, { kind: 'account' }>

export type DeliveryFailure = Readonly<{ kind: 'rejected'; failure: ModelDeliveryFailure }>

export type DeliveryStanding =
  | Readonly<{ status: 'pending' }>
  | Readonly<{ status: 'waiting'; reason: string }>
  | Readonly<{ status: 'saved'; receipt: ModelSavedReceipt }>
  | Readonly<{ status: 'unknown' }>
  | Readonly<{ status: 'failed'; failure: DeliveryFailure }>

export type HeldDelivery<D extends ModelDelivery = ModelDelivery> = Readonly<{
  delivery: D
  standing: DeliveryStanding
  attempts: number
}>

export type HeldAccount = HeldDelivery<AccountDelivery> & Readonly<{ reservation: string }>

export type ResultPushRecord = Readonly<{
  tenant: TenantId
  call: ModelCallId
  operations: Readonly<{ read: ModelOperationId; ack: ModelOperationId; abandon: ModelOperationId }>
  origin: Readonly<{ reference: ModelInvocationRef; consumer: ConsumerRef }> | null
  result: HeldDelivery<ResultDelivery> | null
  acknowledgement: 'none' | 'unknown' | 'acknowledged' | 'abandoned'
  cleanup: 'pending' | 'released'
  delivered: Readonly<Record<string, string | null>>
  accounts: readonly HeldAccount[]
}>

export interface ResultPushLedger {
  claim(): () => void
  read(target: Target): ResultPushRecord | undefined
  write(record: ResultPushRecord): void
  records(): readonly ResultPushRecord[]
}

function keyOf(target: Target): string | undefined {
  const text = tenantCodec.encode(target.tenant)
  return text.ok ? JSON.stringify([text.value, target.call]) : undefined
}

export function createMemoryResultPushLedger(): ResultPushLedger {
  const records = new Map<string, ResultPushRecord>()
  let held = false
  return {
    claim() {
      if (held) throw new Error('model result push: the ledger already has a writer')
      held = true
      let released = false
      return () => {
        if (released) return
        released = true
        held = false
      }
    },
    read(target) {
      const key = keyOf(target)
      return key === undefined ? undefined : records.get(key)
    },
    write(record) {
      const key = keyOf(record)
      if (key === undefined) throw new TypeError('model result push: the tenant is not minted')
      records.set(key, record)
    },
    records: () => [...records.values()],
  }
}

export type ResultPushRecovery = Readonly<{
  scopes(): Reply<readonly Access<unknown>[]>
}>

type Receiver = ModelResultReceiver<unknown>

export type ModelCrossingLocal = Readonly<{
  calls: ModelRuntime<unknown>['calls']
  receiverOf(owner: string): Receiver | null
}>

export type ModelCrossingBetween = Readonly<{
  calls?: ModelRuntime<unknown>['calls']
  receiver?(consumer: ModelDelivery['consumer'], registered: Receiver | null): Receiver | null
  close?(): void
}>

export type ResultPushOptions = Readonly<{
  ledger: ResultPushLedger
  limits: ResultPushLimits
  recovery?: ResultPushRecovery
  lookup?: NonNullable<ModelSendBoundary<unknown>['lookupCost']>
  /** Asks after a job that outlived its call. */
  follow?: NonNullable<ModelSendBoundary<unknown>['follow']>
  crossing?(local: ModelCrossingLocal): ModelCrossingBetween
}>

export type RuntimeEvent =
  | Readonly<{ kind: 'no-receiver' }>
  | Readonly<{ kind: 'push-waiting'; reason: string }>
  | Readonly<{ kind: 'push-unknown' }>
  | Readonly<{ kind: 'push-failed'; failure: 'rejected' | 'receipt-mismatch'; detail: string }>
  | Readonly<{ kind: 'freeze-failed'; step: string }>
  | Readonly<{ kind: 'ack-failed'; failure: ModelFailure['kind'] }>
  | Readonly<{ kind: 'abandon-failed'; failure: ModelFailure['kind'] }>
  | Readonly<{ kind: 'cost-lookup-pending'; reason: string }>
  | Readonly<{ kind: 'late-products-pending'; reason: string }>
  | Readonly<{ kind: 'late-account-unconfirmed'; failure: ModelFailure['kind'] }>
  | Readonly<{ kind: 'cleanup-pending'; reason: string }>
  | Readonly<{ kind: 'late-account-refused'; pending: number }>
  | Readonly<{ kind: 'blocked'; failure: ModelFailure['kind'] }>
  | Readonly<{ kind: 'work-threw' }>
  | Readonly<{
      kind: 'recovery-failed'
      step: 'scopes' | 'scan' | 'load' | 'wait'
      failure: string
      again: boolean
    }>
  | Readonly<{ kind: 'recovered'; woken: number }>

const mismatched = (detail: string) =>
  ({ kind: 'push-failed', failure: 'receipt-mismatch', detail }) as const

async function originOf(
  stage: Pick<StageInput, 'commands' | 'report'>,
  target: Target,
  principal: unknown,
): Promise<ResultPushRecord['origin']> {
  return (await originRead(stage, target, principal))?.origin ?? null
}

function materialReleased(reply: Readonly<{ failure: ModelFailure }> | object): boolean {
  if (!('failure' in reply)) return false
  const { failure } = reply
  return failure.kind === 'invalid' && failure.reason === 'recovery-material-released'
}

async function originRead(
  { commands, report }: Pick<StageInput, 'commands' | 'report'>,
  target: Target,
  principal: unknown,
): Promise<Readonly<{
  origin: NonNullable<ResultPushRecord['origin']>
  custody: CustodyState['kind']
}> | null> {
  const read = await commands.loadOrigin({ ...target, principal })
  if ('failure' in read) {
    report({ kind: 'freeze-failed', step: 'late-account-origin' })
    return null
  }
  const reference = encodeModelInvocationRef({ ...target, admission: read.ok.admission })
  if ('failure' in reference) return null
  return {
    origin: frozen({ reference: reference.ok, consumer: read.ok.consumer }),
    custody: read.ok.custody.kind,
  }
}

function newOperation(): ModelOperationId {
  const decoded = decodeModelOperationId(`mop_${randomUUID()}`)
  if ('ok' in decoded) return decoded.ok
  throw new Error('invalid generated Model operation')
}

function replaces(standing: DeliveryStanding, next: DeliveryStanding): boolean {
  if (standing.status === 'saved') return false
  if (standing.status === 'unknown') return next.status === 'saved'
  return true
}

function dropBody(record: ResultPushRecord): ResultPushRecord {
  const held = record.result
  if (held === null) return record
  return {
    ...record,
    result: { ...held, delivery: frozen({ ...held.delivery, parts: [], accounts: [] }) },
  }
}

function refuse(diagnostic: string): Awaited<ReturnType<ModelCommands<unknown>['recordLateFact']>> {
  return { failure: { kind: 'unavailable', dependency: DEPENDENCY, diagnostic } }
}

type Arrival = Readonly<{
  target: Target
  held: HeldAccount
  origin: NonNullable<ResultPushRecord['origin']>
}>

type StageInput = Readonly<{
  commands: ModelCommands<unknown>
  authority: ModelHostAuthority<unknown>
  scanBatchSize: number
  clock: ModelClock
  report(event: RuntimeEvent): void
  released?(target: Readonly<{ tenant: TenantId; call: ModelCallId }>): void
  /** Wakes the drive of a call the start scan found not settled. */
  schedule?(target: Readonly<{ tenant: TenantId; call: ModelCallId }>): void
  /** Whether this process still holds the live body of the call; its result waits until it is gone. */
  holdsLiveBody?(target: Readonly<{ tenant: TenantId; call: ModelCallId }>): boolean
}>

export type RuntimeStage = Readonly<{
  commands: ModelCommands<unknown>
  contribute(child: Context, runtime: ModelRuntime<unknown> | undefined): void
  stop(): Promise<void>
  idle(signal: AbortSignal): Promise<number>
  delivering(target: Target): boolean
  /** Whether the start scan has looked at this call, or has looked at every call. */
  scanned(call: ModelCallId): boolean
  /** Where the events of a live call go: the receiver of its consumer. */
  liveEvents: LiveEventPort
}>

class RuntimeContribution extends ModelRuntimeService<unknown> {
  readonly calls: ModelRuntime<unknown>['calls']
  readonly consumption: ModelRuntime<unknown>['consumption']
  readonly instances: ModelRuntime<unknown>['instances']
  declare readonly warmth?: NonNullable<ModelRuntime<unknown>['warmth']>

  constructor(
    ctx: Context,
    runtime: ModelRuntime<unknown>,
    table: ModelResultReceiverTable<unknown>,
  ) {
    super(ctx, table)
    const calls: ModelRuntime<unknown>['calls'] = {
      admit: input => runtime.calls.admit(input),
      inspect: input => runtime.calls.inspect(input),
      contact: input => runtime.calls.contact(input),
      dispatches: input => runtime.calls.dispatches(input),
      cancel: input => runtime.calls.cancel(input),
    }
    const consumption: ModelRuntime<unknown>['consumption'] = {
      beginRead: input => runtime.consumption.beginRead(input),
      readNext: input => runtime.consumption.readNext(input),
      closeRead: input => runtime.consumption.closeRead(input),
      acknowledge: input => runtime.consumption.acknowledge(input),
    }
    const instances: ModelRuntime<unknown>['instances'] = {
      connect: input => runtime.instances.connect(input),
    }
    this.calls = Object.freeze(calls)
    this.consumption = Object.freeze(consumption)
    this.instances = Object.freeze(instances)
    if (runtime.warmth !== undefined) this.warmth = Object.freeze({ ...runtime.warmth })
  }
}

export function createRuntimeStage(
  input: StageInput,
  options: ResultPushOptions | undefined,
): RuntimeStage {
  if (options === undefined)
    return {
      commands: input.commands,
      contribute(_child, runtime) {
        if (runtime !== undefined)
          throw new TypeError('model host: a runtime facade needs the result push options')
      },
      idle: async () => 0,
      stop: async () => {},
      delivering: () => false,
      scanned: () => true,
      liveEvents: { deliver: async () => 'waiting', exited: () => {} },
    }
  return createResultPush(input, { ...options, limits: checkedLimits(options.limits) })
}

type Drive = ModelDriveInput<unknown>

async function cleanupExecution(
  { commands, report, clock }: Pick<StageInput, 'commands' | 'report' | 'clock'>,
  record: ResultPushRecord,
  drive: Drive,
): Promise<ExecutionRef | 'released' | null> {
  const access = { principal: drive.principal, tenant: record.tenant }
  const recovery = await commands.loadRecovery({ ...access, call: record.call })
  if (materialReleased(recovery)) return 'released'
  if ('failure' in recovery) {
    report({ kind: 'cleanup-pending', reason: recovery.failure.kind })
    return null
  }
  const { execution, state } = recovery.ok
  if (state.custody.kind !== 'producer' && state.custody.cleanup === 'released') return 'released'
  if (wantsWarmth(state, clock.now())) return null
  if (execution === null) report({ kind: 'cleanup-pending', reason: 'no-execution' })
  if (execution === null || execution.instance === drive.instance) return execution
  const claimed = await commands.claim(drive)
  if ('ok' in claimed) return claimed.ok
  report({ kind: 'cleanup-pending', reason: claimed.failure.kind })
  return null
}

async function advanceCleanup(
  { commands, report }: Pick<StageInput, 'commands' | 'report'>,
  limits: Readonly<{ maxCleanupSteps: number }>,
  execution: ExecutionRef,
): Promise<boolean> {
  for (let step = 0; step < limits.maxCleanupSteps; step += 1) {
    const advanced = await commands.advanceCleanup({ ...execution, operation: newOperation() })
    if ('failure' in advanced) {
      report({ kind: 'cleanup-pending', reason: advanced.failure.kind })
      return false
    }
    if (advanced.ok.kind === 'producer') continue
    if (advanced.ok.cleanup === 'released') return true
    if (advanced.ok.cleanup === 'blocked') {
      report({ kind: 'cleanup-pending', reason: 'blocked' })
      return false
    }
  }
  report({ kind: 'cleanup-pending', reason: 'steps' })
  return false
}

function blankRecord(target: Target): ResultPushRecord {
  return {
    tenant: target.tenant,
    call: target.call,
    operations: { read: newOperation(), ack: newOperation(), abandon: newOperation() },
    origin: null,
    result: null,
    acknowledgement: 'none',
    cleanup: 'pending',
    delivered: {},
    accounts: [],
  }
}

function crossingSlot(crossing: ResultPushOptions['crossing']) {
  let registered: (owner: string) => Receiver | null = () => null
  let between: ModelCrossingBetween = {}
  return {
    receiverOf: (owner: string): Receiver | null => registered(owner),
    receiverFor(consumer: ModelDelivery['consumer']): Receiver | null {
      const here = registered(consumer.owner)
      return between.receiver === undefined ? here : between.receiver(consumer, here)
    },
    publish(
      child: Context,
      runtime: ModelRuntime<unknown>,
      table: ModelResultReceiverTable<unknown>,
    ): ModelRuntime<unknown> {
      registered = owner => table.resolve(owner)
      const put = crossing?.({ calls: runtime.calls, receiverOf: registered }) ?? {}
      between = put
      child.effect(() => () => put.close?.(), 'model-host.crossing')
      return put.calls === undefined ? runtime : { ...runtime, calls: put.calls }
    },
  }
}

function createResultPush(input: StageInput, options: ResultPushOptions): RuntimeStage {
  const { commands, authority, clock, report } = input
  const { ledger, limits, recovery } = options
  const dirty = new Map<string, Target>()
  const running = new Map<string, Promise<void>>()
  const reservations = new Map<string, string>()
  const intake = new Map<string, Promise<unknown>>()
  const inbox = new Map<string, Arrival[]>()
  const stopping = new AbortController()
  let phase: 'ready' | 'started' | 'stopped' = 'ready'
  let release: (() => void) | undefined
  let scanning: Promise<void> = Promise.resolve()
  const owing = createPushAgain<Target>({ keyOf, paused, wake, clock, delaysMs: limits.delaysMs })
  const custody = createCustodyEnd({
    ...input,
    ...limits,
    stopping: stopping.signal,
    mark: owing.mark,
  })
  const costs = createCostLookups({ ...input, ...options, operation: newOperation })
  const jobs = createLateProducts({ ...input, ...options, operation: newOperation })
  const late = createLateAccounts({
    ...input,
    operation: newOperation,
    reservations,
    maxPendingPerTenant: limits.maxPendingAccountsPerTenant,
    hold,
  })

  function wake(target: Target): void {
    const key = keyOf(target)
    if (key === undefined) return
    dirty.set(key, { tenant: target.tenant, call: target.call })
    pump()
  }

  function pump(): void {
    if (phase !== 'started') return
    for (const [key, target] of dirty) {
      if (running.size >= limits.maxConcurrentCalls) return
      if (running.has(key)) continue
      dirty.delete(key)
      const task = work(target).finally(() => {
        running.delete(key)
        owing.settle(key, target, ledger.read(target))
        pump()
      })
      running.set(key, task)
    }
  }

  function save(record: ResultPushRecord): ResultPushRecord {
    ledger.write(record)
    return record
  }

  const fresh = (target: Target) => save(blankRecord(target))

  async function work(target: Target): Promise<void> {
    try {
      const resolved = await authority.resolve(target)
      if ('failure' in resolved) {
        report({ kind: 'blocked', failure: resolved.failure.kind })
        owing.mark(target, resolved.failure)
        return
      }
      const access = { principal: resolved.ok.principal, tenant: target.tenant }
      if (!(await late.redeliver(target, access, ledger.read(target)))) owing.mark(target)
      let record = receive(ledger.read(target) ?? fresh(target))
      if (record.origin === null || !custodyEnded(record.acknowledgement))
        record = await freeze(record, access)
      record = await pushResult(record, access)
      record = await clean(save(await custody.end(record, access)), resolved.ok)
      await pushAccounts(record, access)
      owing.owe(target, await lateJobs(record, access))
      owing.owe(target, await costs.step(target.call, access, recordLateFact, stopping.signal))
    } catch {
      report({ kind: 'work-threw' })
      owing.mark(target)
    }
  }

  type Access = Readonly<{ principal: unknown; tenant: TenantId }>

  function receive(record: ResultPushRecord): ResultPushRecord {
    const key = keyOf(record)
    const arrived = key === undefined ? undefined : inbox.get(key)
    if (key === undefined || arrived === undefined) return record
    inbox.delete(key)
    let next = record
    for (const { held, origin } of arrived) {
      const { dispatch, revision } = held.delivery.key
      const known = next.delivered[dispatch]
      if (known !== undefined && known !== null && !laterRevision(revision, known)) {
        reservations.delete(held.reservation)
        continue
      }
      next = {
        ...next,
        origin: next.origin ?? origin,
        delivered: { ...next.delivered, [dispatch]: revision },
        accounts: [...next.accounts, held],
      }
    }
    return save(next)
  }

  async function released(record: ResultPushRecord, access: Access): Promise<ResultPushRecord> {
    const target = { tenant: record.tenant, call: record.call }
    const read = await originRead(input, target, access.principal)
    if (read === null || read.custody === 'producer') return owing.mark(record)
    return save({
      ...record,
      origin: read.origin,
      acknowledgement: read.custody,
      cleanup: 'released',
    })
  }

  async function freeze(record: ResultPushRecord, access: Access): Promise<ResultPushRecord> {
    const call = { ...access, call: record.call }
    const recovery = await commands.loadRecovery(call)
    if (materialReleased(recovery)) return released(record, access)
    if ('failure' in recovery) {
      report({ kind: 'freeze-failed', step: 'recovery' })
      return owing.mark(record, recovery.failure)
    }
    const { state, admission } = recovery.ok
    if (state.phase !== 'settled') return record
    const reference = encodeModelInvocationRef({
      tenant: record.tenant,
      call: record.call,
      admission,
    })
    if ('failure' in reference) {
      report({ kind: 'freeze-failed', step: 'reference' })
      return record
    }
    const origin = frozen({ reference: reference.ok, consumer: state.consumer })
    if (state.custody.kind !== 'producer')
      return save({ ...record, origin, acknowledgement: state.custody.kind })
    if (record.result !== null) return record
    const dispatches = await commands.dispatches(call)
    if ('failure' in dispatches) {
      report({ kind: 'freeze-failed', step: 'dispatches' })
      return owing.mark(record, dispatches.failure)
    }
    const parts = await readParts(record, access, state.settlement.version)
    if (parts === 'acknowledged')
      return save({ ...record, origin, acknowledgement: 'acknowledged' })
    if (parts === null) return record
    const asked = askedOf(dispatches.ok)
    const delivery = frozen<ResultDelivery>({
      kind: 'result',
      key: { kind: 'result', reference: reference.ok, result: state.settlement.version },
      consumer: state.consumer,
      settlement: state.settlement,
      parts,
      accounts: asked.accounts,
    })
    const accounts = record.accounts.filter(held => {
      const known = asked.delivered[held.delivery.key.dispatch]
      const later =
        known === undefined || known === null || laterRevision(held.delivery.key.revision, known)
      if (!later) reservations.delete(held.reservation)
      return later
    })
    return save({
      ...record,
      origin,
      result: { delivery, standing: { status: 'pending' }, attempts: 0 },
      delivered: { ...record.delivered, ...asked.delivered },
      accounts,
    })
  }

  async function readParts(
    record: ResultPushRecord,
    access: Access,
    result: ResultDelivery['key']['result'],
  ): Promise<ResultPart[] | 'acknowledged' | null> {
    const call = { ...access, call: record.call }
    const started = await commands.acquireRead({
      ...call,
      operation: record.operations.read,
      result,
    })
    if ('failure' in started) {
      report({ kind: 'freeze-failed', step: 'read' })
      owing.mark(record, started.failure)
      return null
    }
    if (started.ok.kind === 'acknowledged') return 'acknowledged'
    const { read } = started.ok
    const parts: ResultPart[] = []
    let state = started.ok.value
    for (;;) {
      if (state.kind === 'ended') {
        report({ kind: 'freeze-failed', step: `read-${state.reason}` })
        return null
      }
      parts.push(...state.page.parts)
      if (state.page.next === null) break
      const next = await commands.nextRead({ ...call, read, after: state.page.next })
      if ('failure' in next) {
        report({ kind: 'freeze-failed', step: 'read' })
        owing.mark(record, next.failure)
        return null
      }
      state = next.ok
    }
    const closed = await commands.endRead({ ...call, read })
    if ('failure' in closed) report({ kind: 'freeze-failed', step: 'close-read' })
    return parts
  }

  async function push<D extends ModelDelivery>(
    held: HeldDelivery<D>,
    access: Access,
  ): Promise<HeldDelivery<D>> {
    const { delivery } = held
    let { standing, attempts } = held
    const conclude = (next: DeliveryStanding) => {
      if (replaces(standing, next)) standing = next
    }
    const receiver = receivers.receiverFor(delivery.consumer)
    if (receiver === null) {
      report({ kind: 'no-receiver' })
      conclude({ status: 'waiting', reason: 'no-receiver' })
      return { delivery, standing, attempts }
    }
    for (let redeliveries = 0; ; redeliveries += 1) {
      if (stopping.signal.aborted) break
      attempts += 1
      let outcome: Awaited<ReturnType<ModelResultReceiver<unknown>['push']>>
      try {
        outcome = await receiver.push({ access, delivery, signal: stopping.signal })
      } catch {
        outcome = { failure: { kind: 'outcome-unknown' } }
      }
      const answer = answerOf(delivery, outcome)
      if ('saved' in answer) {
        conclude({ status: 'saved', receipt: answer.saved })
        break
      }
      if (answer.foreign !== null) report(mismatched(answer.foreign))
      const { failure } = answer
      if (failure.kind === 'outcome-unknown') {
        conclude({ status: 'unknown' })
        if (redeliveries >= limits.maxRedeliveries) {
          report({ kind: 'push-unknown' })
          break
        }
        continue
      }
      if (
        failure.kind === 'unavailable' ||
        failure.kind === 'backpressured' ||
        failure.kind === 'cancelled-before-accept'
      ) {
        report({ kind: 'push-waiting', reason: failure.kind })
        conclude({ status: 'waiting', reason: failure.kind })
      } else {
        report({ kind: 'push-failed', failure: 'rejected', detail: refusalOf(delivery, failure) })
        conclude({ status: 'failed', failure: { kind: 'rejected', failure } })
      }
      break
    }
    return { delivery, standing, attempts }
  }

  const receivers = crossingSlot(options.crossing)
  const resolveReceiver = receivers.receiverOf

  async function pushResult(record: ResultPushRecord, access: Access): Promise<ResultPushRecord> {
    const held = record.result
    if (held === null || custodyEnded(record.acknowledgement) || !due(held)) return record
    if (input.holdsLiveBody?.(record) === true) return record
    return save({ ...record, result: await push(held, access) })
  }

  async function clean(record: ResultPushRecord, drive: Drive): Promise<ResultPushRecord> {
    if (!custodyEnded(record.acknowledgement) || record.cleanup === 'released') return record
    const execution = await cleanupExecution(input, record, drive)
    if (execution === null) return record
    if (execution === 'released' || (await advanceCleanup(input, limits, execution))) {
      const released = save(dropBody({ ...record, cleanup: 'released' }))
      input.released?.({ tenant: record.tenant, call: record.call })
      return released
    }
    return record
  }

  async function pushAccounts(record: ResultPushRecord, access: Access): Promise<void> {
    const resultDone = record.acknowledgement === 'acknowledged' || savedResultOf(record) !== null
    if (!resultDone || record.origin === null) return
    let current = record
    for (const [index, held] of current.accounts.entries()) {
      if (!due(held)) {
        if (held.standing.status === 'saved') reservations.delete(held.reservation)
        continue
      }
      const pushed = await push(held, access)
      const accounts = current.accounts.with(index, { ...pushed, reservation: held.reservation })
      current = save({ ...current, accounts })
      const closure = closureOf(pushed.standing)
      if (closure === null) return
      reservations.delete(held.reservation)
      const { dispatch, revision } = held.delivery.key
      await late.confirm(access, current.call, { dispatch, revision }, closure)
    }
  }

  /** What a job gives after its call goes to the consumer only once the result that ended the call has. */
  async function lateJobs(record: ResultPushRecord, access: Access): Promise<number | null> {
    const { origin, acknowledgement } = record
    if (origin === null || acknowledgement === 'abandoned') return null
    if (acknowledgement !== 'acknowledged' && savedResultOf(record) === null) return null
    const deliver = async (delivery: ProductsDelivery) => {
      const pushed = await push({ delivery, standing: { status: 'pending' }, attempts: 0 }, access)
      return closureOf(pushed.standing)
    }
    const stop = stopping.signal
    return jobs.step({ call: record.call, access, origin, recordLateFact, deliver, stopping: stop })
  }

  async function recordLateFact(
    late: Parameters<ModelCommands<unknown>['recordLateFact']>[0],
  ): ReturnType<ModelCommands<unknown>['recordLateFact']> {
    if (late.fact.kind !== 'account') return commands.recordLateFact(late)
    if (phase === 'stopped') return refuse('result-push-stopped')
    const target = { tenant: late.tenant, call: late.call }
    const callKey = keyOf(target)
    const tenantText = tenantCodec.encode(late.tenant)
    if (callKey === undefined || !tenantText.ok) return commands.recordLateFact(late)
    const reservation = JSON.stringify([tenantText.value, late.operation])
    if (!reservations.has(reservation)) {
      const pending = pendingOf(reservations, tenantText.value)
      if (pending >= limits.maxPendingAccountsPerTenant) {
        report({ kind: 'late-account-refused', pending })
        return refuse('late-account-capacity')
      }
      reservations.set(reservation, tenantText.value)
    }
    // The accounts of one call are accepted and frozen one after the other, so a revision that is
    // read right after its commit is the revision that this commit made.
    const previous = intake.get(callKey) ?? Promise.resolve()
    const accepted = previous.then(() => accept(late, target, reservation))
    const settled = accepted.catch(() => undefined)
    intake.set(callKey, settled)
    void settled.finally(() => {
      if (intake.get(callKey) === settled) intake.delete(callKey)
    })
    return accepted
  }

  async function accept(
    late: Parameters<ModelCommands<unknown>['recordLateFact']>[0],
    target: Target,
    reservation: string,
  ): ReturnType<ModelCommands<unknown>['recordLateFact']> {
    const result = await commands.recordLateFact(late)
    if ('failure' in result) {
      if (definite(result.failure)) reservations.delete(reservation)
      return result
    }
    if (late.fact.kind !== 'account') return result
    const held = await hold(target, late.dispatch, late.fact.value.revision, reservation)
    if (!held) reservations.delete(reservation)
    wake(target)
    return result
  }

  async function hold(
    target: Target,
    dispatch: DispatchId,
    revision: string,
    reservation: string,
  ): Promise<boolean> {
    const key = keyOf(target)
    if (key === undefined) return false
    const record = ledger.read(target)
    const arrived = inbox.get(key) ?? []
    if (
      record?.accounts.some(item => item.reservation === reservation) === true ||
      arrived.some(item => item.held.reservation === reservation)
    )
      return true
    const known = record?.delivered[dispatch]
    if (known !== undefined && known !== null && !laterRevision(revision, known)) return false
    const resolved = await authority.resolve(target)
    if ('failure' in resolved) {
      report({ kind: 'blocked', failure: resolved.failure.kind })
      return false
    }
    const records = await commands.dispatches({ ...target, principal: resolved.ok.principal })
    if ('failure' in records) {
      report({ kind: 'freeze-failed', step: 'late-account' })
      return false
    }
    const account = records.ok.find(item => item.dispatch === dispatch)?.account ?? null
    if (account === null || account.revision !== revision) {
      report({ kind: 'freeze-failed', step: 'late-account' })
      return false
    }
    const origin =
      ledger.read(target)?.origin ?? (await originOf(input, target, resolved.ok.principal))
    if (origin === null) return false
    const delivery = frozen<AccountDelivery>({
      kind: 'account',
      key: { kind: 'account', reference: origin.reference, dispatch, revision },
      consumer: origin.consumer,
      account,
    })
    const held: HeldAccount = {
      delivery,
      standing: { status: 'pending' },
      attempts: 0,
      reservation,
    }
    inbox.set(key, [...(inbox.get(key) ?? []), { target, held, origin }])
    return true
  }

  async function paused(ms: number): Promise<boolean> {
    try {
      const instant = new Date(Date.parse(clock.now()) + ms).toISOString()
      return (await clock.waitUntil(instant, stopping.signal)) === 'elapsed'
    } catch {
      report({ kind: 'recovery-failed', step: 'wait', failure: 'threw', again: false })
      return false
    }
  }

  const scan = createStartScan(
    {
      commands,
      paused,
      delaysMs: limits.delaysMs,
      report,
      stopping: stopping.signal,
      wake,
      size: input.scanBatchSize,
      ...(input.schedule === undefined ? {} : { schedule: input.schedule }),
    },
    recovery,
  )
  const wrapped = wakingCommands(commands, wake, recordLateFact)

  function receiverAppeared(owner: string): void {
    for (const record of ledger.records())
      if (unfinished(record) && (record.origin === null || record.origin.consumer.owner === owner))
        wake(record)
  }

  return {
    commands: wrapped,
    contribute(child, runtime) {
      if (runtime === undefined)
        throw new TypeError('model host: the result push options need a runtime facade')
      const inner = createModelResultReceiverTable<unknown>()
      const table: ModelResultReceiverTable<unknown> = {
        register(ctx, owner, receiver) {
          const removal = inner.register(ctx, owner, receiver)
          receiverAppeared(owner)
          return removal
        },
        resolve: owner => inner.resolve(owner),
      }
      release = ledger.claim()
      new RuntimeContribution(child, receivers.publish(child, runtime, table), table)
      phase = 'started'
      for (const record of ledger.records()) if (unfinished(record)) wake(record)
      pump()
      scanning = scan.run()
    },
    idle: signal => whenEmpty(running, signal),
    scanned: call => scan.scanned(call),
    liveEvents: createLiveEvents({
      authority,
      reference: async (target, principal) =>
        (await originRead(input, target, principal))?.origin.reference ?? null,
      receiver: owner => resolveReceiver(owner),
      exited: wake,
    }),
    delivering(target) {
      const key = keyOf(target)
      if (phase !== 'started' || key === undefined) return false
      if (dirty.has(key) || running.has(key) || owing.waits(key)) return true
      return awaitsReceiver(ledger.read(target), owner => resolveReceiver(owner))
    },
    async stop() {
      if (phase === 'stopped') return
      phase = 'stopped'
      stopping.abort()
      await scanning
      dirty.clear()
      await Promise.allSettled(running.values())
      // An account that was accepted before the stop is frozen into the inbox by its intake. No
      // intake starts after the stop, so these are the last ones.
      await Promise.allSettled(intake.values())
      for (const [first] of inbox.values())
        if (first !== undefined) receive(ledger.read(first.target) ?? fresh(first.target))
      release?.()
      release = undefined
    },
  }
}

export function reportRuntimeEvent(ctx: Context, event: RuntimeEvent): void {
  switch (event.kind) {
    case 'no-receiver':
      ctx.logger.warn('model result push: no receiver is registered for the consumer owner')
      return
    case 'push-waiting':
      ctx.logger.info(`model result push: a delivery waits (${event.reason})`)
      return
    case 'push-unknown':
      ctx.logger.warn('model result push: a delivery stays unknown after its redeliveries')
      return
    case 'push-failed':
      ctx.logger.warn(`model result push: a push failed (${event.failure}): ${event.detail}`)
      return
    case 'freeze-failed':
      ctx.logger.warn(`model result push: a delivery could not be frozen (${event.step})`)
      return
    case 'ack-failed':
      ctx.logger.warn(`model result push: the acknowledgement did not complete (${event.failure})`)
      return
    case 'abandon-failed':
      ctx.logger.warn(`model result push: the abandonment did not complete (${event.failure})`)
      return
    case 'cost-lookup-pending':
      ctx.logger.warn(`model result push: a cost lookup stays pending (${event.reason})`)
      return
    case 'late-products-pending':
      ctx.logger.warn(`model result push: late products stay pending (${event.reason})`)
      return
    case 'late-account-unconfirmed':
      ctx.logger.warn(
        `model result push: a delivered late account is not confirmed (${event.failure})`,
      )
      return
    case 'cleanup-pending':
      ctx.logger.warn(`model result push: the cleanup stays pending (${event.reason})`)
      return
    case 'late-account-refused':
      ctx.logger.warn(
        `model result push: a late account was refused, ${event.pending} accounts of the tenant are pending`,
      )
      return
    case 'blocked':
      ctx.logger.warn(`model result push: no trusted principal for a call (${event.failure})`)
      return
    case 'work-threw':
      ctx.logger.warn('model result push: the work of a call threw')
      return
    case 'recovery-failed':
      ctx.logger.warn(
        `model result push: the start scan stopped at ${event.step} (${event.failure}); ${
          event.again ? 'it is scanned again after a pause' : 'the rest waits for the next start'
        }`,
      )
      return
    case 'recovered':
      ctx.logger.info(`model result push: the start scan woke ${event.woken} owed calls`)
      return
  }
}
