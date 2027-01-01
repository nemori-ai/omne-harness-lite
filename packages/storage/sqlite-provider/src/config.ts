import { isAbsolute } from 'node:path'

export type SqliteStorageConfig = Readonly<{
  storageRoot: string
  admissionQueueLimit: number
  admissionPerShare: number
  globalAdmissionLimit: number
  admissionWaitMs: number
  lockWaitMs: number
  maxCommandsPerCommit: number
  maxCommandBytes: number
  maxRequestBytes: number
  globalInFlightWriteBytes: number
  maxJsonDepth: number
  maxResponseBytes: number
  maxOperationResponseBytes: number
  globalWriteResponseBytes: number
  maxDiagnosticBytes: number
  maxWorkers: number
  reservedWriterSlots: number
  maxReadWorkersPerDomain: number
  readQueuePerDomain: number
  readQueuePerShare: number
  readQueueGlobal: number
  readQueueTimeoutMs: number
  maxReadInputBytes: number
  maxReadResultBytes: number
  globalReadResultBytes: number
  readObservationMs: number
  readerIdleMs: number
  queryQueuePerDomain: number
  queryQueueGlobal: number
  controlQueuePerDomain: number
  controlQueueGlobal: number
  writesPerControlTurn: number
  groupMaxOperations: number
  groupCollectMs: number
  groupMaxInputBytes: number
  groupMaxResponseReservationBytes: number
  groupMaxExecutionSliceMs: number
  walAutocheckpointPages: number
  journalSizeLimitBytes: number
  checkpointIntervalMs: number
  checkpointWalBytes: number
  walReadPauseBytes: number
  walWriteStopBytes: number
  closeDeadlineMs: number
  statementReadings?: boolean
  /** How long the write set of a tenant domain may stay uncommitted. Absent or 0: every group commits at once. */
  writeSetLingerMs?: number
  /** This process is the holder of the domains of one owner: each is opened under the exclusive lock. */
  exclusiveOwnerDomains?: boolean
  /** How long a writer nobody used stays. Absent or 0: until another domain needs its slot. */
  writerIdleMs?: number
  /** Slots writers leave to readers. Absent or 0: writers may take every slot. */
  reservedReaderSlots?: number
  /** How long a writer keeps its seat before it may be marked leaving for a waiting domain. Absent or 0: no minimum stay. */
  writerMinStayMs?: number
  /** How long a domain waits for a seat before it is told there is no slot. Absent or 0: until a seat is granted. */
  slotWaitMs?: number
  ownerWriterThreads?: number
  maxOwnerWriters?: number
  maxRetainedDomains?: number
}>

export type ConfigProblem = Readonly<{ field: string; rule: string }>

export type ConfigJudgement =
  | Readonly<{ kind: 'valid'; config: SqliteStorageConfig }>
  | Readonly<{ kind: 'invalid'; problems: readonly ConfigProblem[] }>

type NumericField = Exclude<
  keyof SqliteStorageConfig,
  | 'storageRoot'
  | 'statementReadings'
  | 'writeSetLingerMs'
  | 'exclusiveOwnerDomains'
  | 'writerIdleMs'
  | 'reservedReaderSlots'
  | 'writerMinStayMs'
  | 'slotWaitMs'
  | 'ownerWriterThreads'
  | 'maxOwnerWriters'
  | 'maxRetainedDomains'
>

const NUMERIC_FIELDS: readonly NumericField[] = [
  'admissionQueueLimit',
  'admissionPerShare',
  'globalAdmissionLimit',
  'admissionWaitMs',
  'lockWaitMs',
  'maxCommandsPerCommit',
  'maxCommandBytes',
  'maxRequestBytes',
  'globalInFlightWriteBytes',
  'maxJsonDepth',
  'maxResponseBytes',
  'maxOperationResponseBytes',
  'globalWriteResponseBytes',
  'maxDiagnosticBytes',
  'maxWorkers',
  'reservedWriterSlots',
  'maxReadWorkersPerDomain',
  'readQueuePerDomain',
  'readQueuePerShare',
  'readQueueGlobal',
  'readQueueTimeoutMs',
  'maxReadInputBytes',
  'maxReadResultBytes',
  'globalReadResultBytes',
  'readObservationMs',
  'readerIdleMs',
  'queryQueuePerDomain',
  'queryQueueGlobal',
  'controlQueuePerDomain',
  'controlQueueGlobal',
  'writesPerControlTurn',
  'groupMaxOperations',
  'groupCollectMs',
  'groupMaxInputBytes',
  'groupMaxResponseReservationBytes',
  'groupMaxExecutionSliceMs',
  'walAutocheckpointPages',
  'journalSizeLimitBytes',
  'checkpointIntervalMs',
  'checkpointWalBytes',
  'walReadPauseBytes',
  'walWriteStopBytes',
  'closeDeadlineMs',
]

type Relation = readonly [left: NumericField, right: NumericField, strict: boolean, rule: string]

const RELATIONS: readonly Relation[] = [
  ['maxCommandBytes', 'maxRequestBytes', false, 'maxCommandBytes <= maxRequestBytes'],
  ['maxRequestBytes', 'groupMaxInputBytes', false, 'maxRequestBytes <= groupMaxInputBytes'],
  [
    'maxRequestBytes',
    'globalInFlightWriteBytes',
    false,
    'maxRequestBytes <= globalInFlightWriteBytes',
  ],
  ['maxDiagnosticBytes', 'maxResponseBytes', false, 'maxDiagnosticBytes <= maxResponseBytes'],
  [
    'maxResponseBytes',
    'maxOperationResponseBytes',
    false,
    'maxResponseBytes <= maxOperationResponseBytes',
  ],
  [
    'maxOperationResponseBytes',
    'groupMaxResponseReservationBytes',
    false,
    'maxOperationResponseBytes <= groupMaxResponseReservationBytes',
  ],
  [
    'groupMaxResponseReservationBytes',
    'globalWriteResponseBytes',
    false,
    'groupMaxResponseReservationBytes <= globalWriteResponseBytes',
  ],
  ['groupMaxOperations', 'admissionQueueLimit', false, 'groupMaxOperations <= admissionQueueLimit'],
  [
    'admissionQueueLimit',
    'globalAdmissionLimit',
    false,
    'admissionQueueLimit <= globalAdmissionLimit',
  ],
  ['admissionPerShare', 'admissionQueueLimit', false, 'admissionPerShare <= admissionQueueLimit'],
  ['readQueuePerDomain', 'readQueueGlobal', false, 'readQueuePerDomain <= readQueueGlobal'],
  ['readQueuePerShare', 'readQueuePerDomain', false, 'readQueuePerShare <= readQueuePerDomain'],
  ['queryQueuePerDomain', 'queryQueueGlobal', false, 'queryQueuePerDomain <= queryQueueGlobal'],
  [
    'controlQueuePerDomain',
    'controlQueueGlobal',
    false,
    'controlQueuePerDomain <= controlQueueGlobal',
  ],
  ['reservedWriterSlots', 'maxWorkers', true, 'reservedWriterSlots < maxWorkers'],
  [
    'maxReadResultBytes',
    'globalReadResultBytes',
    false,
    'maxReadResultBytes <= globalReadResultBytes',
  ],
  [
    'journalSizeLimitBytes',
    'walReadPauseBytes',
    false,
    'journalSizeLimitBytes <= walReadPauseBytes',
  ],
  ['checkpointWalBytes', 'walReadPauseBytes', false, 'checkpointWalBytes <= walReadPauseBytes'],
  ['walReadPauseBytes', 'walWriteStopBytes', true, 'walReadPauseBytes < walWriteStopBytes'],
]

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const ZERO_ALLOWED: ReadonlySet<NumericField> = new Set(['groupCollectMs', 'admissionWaitMs'])

function integerOk(value: unknown, field: NumericField): value is number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return false
  return ZERO_ALLOWED.has(field) ? value >= 0 : value > 0
}

function optionalProblems(input: Readonly<Record<string, unknown>>): ConfigProblem[] {
  const given = (field: string): boolean => input[field] !== undefined
  const whole = (value: unknown): boolean =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
  return [
    ...['statementReadings', 'exclusiveOwnerDomains']
      .filter(field => given(field) && typeof input[field] !== 'boolean')
      .map(field => ({ field, rule: 'must be a boolean when given' })),
    ...['writeSetLingerMs', 'writerIdleMs', 'reservedReaderSlots', 'writerMinStayMs', 'slotWaitMs']
      .filter(field => given(field) && !whole(input[field]))
      .map(field => ({ field, rule: 'must be a finite integer, 0 or more, when given' })),
  ]
}

function slotWaitProblems(
  input: Record<string, unknown>,
  bad: ReadonlySet<string>,
): ConfigProblem[] {
  const wait = input['slotWaitMs']
  if (wait === undefined || bad.has('lockWaitMs')) return []
  if (typeof wait !== 'number' || !Number.isSafeInteger(wait) || wait < 0) return []
  return wait < (input['lockWaitMs'] as number)
    ? [{ field: 'slotWaitMs', rule: 'slotWaitMs >= lockWaitMs' }]
    : []
}

function readerSlotsProblems(
  input: Record<string, unknown>,
  bad: ReadonlySet<string>,
): ConfigProblem[] {
  const readers = input['reservedReaderSlots']
  if (typeof readers !== 'number' || bad.has('maxWorkers') || bad.has('reservedWriterSlots'))
    return []
  const fits = readers + (input['reservedWriterSlots'] as number) < (input['maxWorkers'] as number)
  const rule = 'reservedReaderSlots + reservedWriterSlots < maxWorkers'
  return fits ? [] : [{ field: 'reservedReaderSlots', rule }]
}

function retainedProblems(
  input: Record<string, unknown>,
  bad: ReadonlySet<string>,
): ConfigProblem[] {
  const field = 'maxRetainedDomains'
  const { [field]: retained, maxOwnerWriters: owners = 0 } = input
  if (retained === undefined) return []
  if (!Number.isSafeInteger(retained) || Number(retained) <= 0)
    return [{ field, rule: 'must be a finite positive integer, when given' }]
  if (bad.has('maxWorkers') || Number(input['maxWorkers']) + Number(owners) <= Number(retained))
    return []
  return [{ field, rule: 'maxWorkers + maxOwnerWriters <= maxRetainedDomains' }]
}

function sharedThreadProblems(
  input: Record<string, unknown>,
  bad: ReadonlySet<string>,
): ConfigProblem[] {
  const { ownerWriterThreads: threads, maxOwnerWriters: open } = input
  if (threads === undefined && open === undefined) return []
  const positive = (value: unknown): value is number =>
    Number.isSafeInteger(value) && Number(value) > 0
  const wrong = Object.entries({ ownerWriterThreads: threads, maxOwnerWriters: open }).filter(
    ([, value]) => !positive(value),
  )
  if (wrong.length > 0)
    return wrong.map(([field]) => ({
      field,
      rule: 'must be a finite positive integer, given with the other',
    }))
  if (Number(open) < Number(threads))
    return [{ field: 'maxOwnerWriters', rule: 'ownerWriterThreads <= maxOwnerWriters' }]
  if (
    ['maxWorkers', 'reservedWriterSlots', 'maxReadWorkersPerDomain'].some(field => bad.has(field))
  )
    return []
  if (Number(input['reservedWriterSlots']) < 2)
    return [{ field: 'ownerWriterThreads', rule: 'reservedWriterSlots >= 2 when given' }]
  const others = Number(input['reservedWriterSlots']) + Number(input['maxReadWorkersPerDomain'])
  return Number(threads) + others <= Number(input['maxWorkers'])
    ? []
    : [
        {
          field: 'ownerWriterThreads',
          rule: 'ownerWriterThreads + reservedWriterSlots + maxReadWorkersPerDomain <= maxWorkers',
        },
      ]
}

export function validateConfig(input: unknown): ConfigJudgement {
  if (!isRecord(input))
    return { kind: 'invalid', problems: [{ field: 'config', rule: 'must be an object' }] }
  const problems: ConfigProblem[] = []
  const root = input['storageRoot']
  if (typeof root !== 'string' || root === '' || !isAbsolute(root))
    problems.push({ field: 'storageRoot', rule: 'must be an absolute path' })
  problems.push(...optionalProblems(input))
  const bad = new Set<string>()
  for (const field of NUMERIC_FIELDS) {
    if (integerOk(input[field], field)) continue
    bad.add(field)
    problems.push({
      field,
      rule: ZERO_ALLOWED.has(field)
        ? 'must be a finite integer, 0 or more'
        : 'must be a finite positive integer',
    })
  }
  for (const [left, right, strict, rule] of RELATIONS) {
    if (bad.has(left) || bad.has(right)) continue
    const a = input[left] as number
    const b = input[right] as number
    if (strict ? a >= b : a > b) problems.push({ field: left, rule })
  }
  const workers = input['maxWorkers']
  const reserved = input['reservedWriterSlots']
  const perDomain = input['maxReadWorkersPerDomain']
  if (
    !bad.has('maxWorkers') &&
    !bad.has('reservedWriterSlots') &&
    !bad.has('maxReadWorkersPerDomain')
  ) {
    if ((perDomain as number) > (workers as number) - (reserved as number))
      problems.push({
        field: 'maxReadWorkersPerDomain',
        rule: 'maxReadWorkersPerDomain <= maxWorkers - reservedWriterSlots',
      })
  }
  problems.push(...readerSlotsProblems(input, bad))
  problems.push(...slotWaitProblems(input, bad))
  problems.push(...sharedThreadProblems(input, bad))
  problems.push(...retainedProblems(input, bad))
  if (problems.length > 0) return { kind: 'invalid', problems }
  return { kind: 'valid', config: input as unknown as SqliteStorageConfig }
}
