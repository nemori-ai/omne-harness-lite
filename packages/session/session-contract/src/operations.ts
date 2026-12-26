import { createHash } from 'node:crypto'
import type {
  Adoption,
  AdvanceRef,
  AgentInstanceRef,
  ConsumptionId,
  DurableEvidence,
  InitialBatch,
  InputId,
  RunId,
  SessionId,
  SessionOperationId,
} from './identity.ts'
import type { BoundedClose, CallBinding, Participation } from './values.ts'
import type { ProducerFact } from './faces.ts'

export type SessionOperationElements =
  | Readonly<{
      kind: 'todo-tool-call' | 'stop-tool-call' | 'workspace-tool-call' | 'loop-tool-call'
      tenant: string
      session: SessionId
      call: string
    }>
  /** A change of what the session selected, asked by another domain: the same owner and request are one operation. */
  | Readonly<{
      kind: 'selection-request'
      tenant: string
      session: SessionId
      owner: string
      request: string
    }>
  | Readonly<{ kind: 'startRun'; session: SessionId; first: InputId; predecessor: RunId | null }>
  | Readonly<{ kind: 'compaction-start'; session: SessionId; request: SessionOperationId }>
  /** A run that waits for an adoption: the same reason for the same first input is one note. */
  | Readonly<{ kind: 'adoption-note'; session: SessionId; first: InputId; reason: string }>
  | Readonly<{
      kind: 'participation'
      execution: string
      operation: string
      joint: Participation['joint']
    }>
  | Readonly<{ kind: 'claim'; run: RunId; instance: AgentInstanceRef; continuity: DurableEvidence }>
  | Readonly<{ kind: 'reload'; run: RunId; candidate: Adoption; handover: DurableEvidence }>
  | Readonly<{ kind: 'release'; advance: AdvanceRef; handover: DurableEvidence }>
  | Readonly<{ kind: 'bounded-close'; run: RunId; basis: BoundedClose }>
  | Readonly<{ kind: 'agent-cancel'; run: RunId; stop: string }>
  | Readonly<{
      kind: 'result'
      command: 'preserveResult' | 'completeExternalConsumption'
      consumption: ConsumptionId
      version: string
    }>
  | Readonly<{ kind: 'external-call'; binding: CallBinding }>
  | Readonly<{
      kind: 'context-reminder' | 'model-projection'
      session: SessionId
      source: DurableEvidence
    }>
  /** A value the session commits into a block it holds, on the session revision a step begins at. */
  | Readonly<{
      kind: 'context-step'
      session: SessionId
      scope: string
      at: string
      value: string
    }>
  /** An authorization a person expressed on a card: the decision names the one operation. */
  | Readonly<{
      kind: 'authorization'
      session: SessionId
      card: DurableEvidence
      decision: DurableEvidence
    }>
  | Readonly<{ kind: 'idle'; session: SessionId; observation: DurableEvidence }>
  | Readonly<{ kind: 'auto-archive'; session: SessionId; idleEvidence: DurableEvidence }>
  | Readonly<{ kind: 'freeze'; session: SessionId; evidence: DurableEvidence }>
  | Readonly<{ kind: 'fact'; fact: ProducerFact }>
  | Readonly<{ kind: 'continuity-handoff'; session: SessionId; successor: SessionId }>
  | Readonly<{ kind: 'continuity-forward'; successor: SessionId; input: InputId }>
  | Readonly<{ kind: 'work-stop'; session: SessionId; run: RunId; request: string }>
export type DriveOperationElements =
  | Readonly<{
      kind: 'invoke'
      execution: string
      initial: InitialBatch
      started: DurableEvidence
    }>
  | Readonly<{ kind: 'submit'; execution: string; input: InputId }>
  | Readonly<{ kind: 'resume'; execution: string; grant: DurableEvidence }>
  | Readonly<{ kind: 'detach'; execution: string; advance: AdvanceRef }>
  | Readonly<{
      kind: 'hand-over'
      execution: string
      advance: AdvanceRef
      reload: SessionOperationId
    }>
  | Readonly<{ kind: 'control'; execution: string; control: SessionOperationId }>
  | Readonly<{
      kind: 'recordResult'
      execution: string
      consumption: ConsumptionId
      version: string
      transfer: 'custody' | 'processed' | 'none'
    }>

function isIndexKey(key: string): boolean {
  const index = Number(key)
  return Number.isInteger(index) && index >= 0 && index <= 4_294_967_294 && String(index) === key
}

function canonicalKeys(keys: readonly string[]): string[] {
  const indexes: string[] = []
  const names: string[] = []
  for (const key of keys) {
    if (isIndexKey(key)) indexes.push(key)
    else names.push(key)
  }
  indexes.sort((left, right) => Number(left) - Number(right))
  return [...indexes, ...names.sort()]
}

function writeCanonicalRecord(
  record: Readonly<Record<string, unknown>>,
  seen: Set<object>,
): string | undefined {
  const parts: string[] = []
  for (const key of canonicalKeys(Object.keys(record))) {
    const item = writeCanonical(record[key], seen)
    if (item !== undefined) parts.push(`${JSON.stringify(key)}:${item}`)
  }
  return `{${parts.join(',')}}`
}

function writeCanonicalArray(items: readonly unknown[], seen: Set<object>): string {
  const parts: string[] = []
  for (let index = 0; index < items.length; index += 1) {
    const item = writeCanonical(items[index], seen)
    parts.push(item === undefined ? 'null' : item)
  }
  return `[${parts.join(',')}]`
}

function writeCanonicalObject(member: object, seen: Set<object>): string | undefined {
  const toJSON = (member as { toJSON?: unknown }).toJSON
  if (typeof toJSON === 'function')
    return writeCanonical((toJSON as () => unknown).call(member), seen)
  if (seen.has(member)) throw new TypeError('Converting circular structure to JSON')
  seen.add(member)
  try {
    return Array.isArray(member)
      ? writeCanonicalArray(member, seen)
      : writeCanonicalRecord(member as Readonly<Record<string, unknown>>, seen)
  } finally {
    seen.delete(member)
  }
}

const OBJECT_MEMBER = Symbol('object')

function scalarCanonical(member: unknown): string | undefined | typeof OBJECT_MEMBER {
  if (member === null) return 'null'
  if (typeof member === 'string') return JSON.stringify(member)
  if (typeof member === 'number') return Number.isFinite(member) ? String(member) : 'null'
  if (typeof member === 'boolean') return member ? 'true' : 'false'
  if (typeof member === 'bigint') throw new TypeError('Do not know how to serialize a BigInt')
  if (typeof member === 'object') return OBJECT_MEMBER
  return undefined
}

function writeCanonical(member: unknown, seen: Set<object>): string | undefined {
  const scalar = scalarCanonical(member)
  if (scalar === OBJECT_MEMBER) return writeCanonicalObject(member as object, seen)
  return scalar
}

export function canonicalText(value: unknown): string {
  return writeCanonical(value, new Set()) as string
}

export function digestOf(value: unknown): string {
  return createHash('sha256').update(canonicalText(value)).digest('hex')
}

function factElements(fact: ProducerFact): unknown {
  switch (fact.kind) {
    case 'input-handover':
      return { kind: fact.kind, execution: fact.execution, input: fact.input }
    case 'agent-exit':
      return { kind: fact.kind, advance: fact.advance }
    case 'execution':
    case 'account':
    case 'files-touched':
      return {
        kind: fact.kind,
        producer: fact.producer,
        record: fact.source.record,
        revision: fact.source.revision,
      }
    case 'others-changed':
      return { kind: fact.kind, record: fact.source.record, revision: fact.source.revision }
    case 'release':
      return { kind: fact.kind, consumption: fact.consumption, version: fact.result.version }
    case 'control-refused':
      return { kind: fact.kind, control: fact.control, execution: fact.execution }
    case 'cascade':
      return {
        kind: fact.kind,
        child: fact.child,
        childOperation: fact.childOperation,
        ...(fact.refusal === undefined ? {} : { refused: true }),
      }
    case 'routed-input':
      return { kind: fact.kind, originalOperation: fact.originalOperation }
    case 'continuity-handoff':
      return { kind: fact.kind, successor: fact.successor, createOperation: fact.createOperation }
    case 'scope-release':
      return {
        kind: fact.kind,
        archive: fact.archive,
        scope: fact.scope,
        record: fact.source.record,
        revision: fact.source.revision,
      }
  }
}

export function deriveSessionOperation(elements: SessionOperationElements): SessionOperationId {
  if (elements.kind === 'todo-tool-call' || elements.kind === 'stop-tool-call')
    return `sop_${digestOf({
      kind: elements.kind,
      tenant: elements.tenant,
      session: elements.session,
      call: elements.call,
    })}` as SessionOperationId
  const stable =
    elements.kind === 'fact' ? { kind: 'fact', fact: factElements(elements.fact) } : elements
  return `sop_${digestOf(stable)}` as SessionOperationId
}

export function deriveDriveOperation(elements: DriveOperationElements): string {
  return `dop_${digestOf(elements)}`
}

export const INGRESS_FAMILIES = Object.freeze({
  control: 'session-public/1-control',
  accept: 'session-public/1-accept',
  create: 'session-public/1-create',
  mode: 'session-public/1-mode',
  withdraw: 'session-public/1-withdraw',
  takeBack: 'session-public/1-take-back',
} as const)
export type IngressFamily = (typeof INGRESS_FAMILIES)[keyof typeof INGRESS_FAMILIES]

export function deriveIngressOperation(
  family: IngressFamily,
  fields: readonly string[],
): SessionOperationId {
  return `sop_${digestOf([family, ...fields])}` as SessionOperationId
}

/** The operations of one input sent through the entry: as a message, as its command, withdrawn. */
export type IngressOperations = Readonly<{
  message: SessionOperationId
  command: SessionOperationId
  withdrawal: SessionOperationId
}>

export function ingressOperations(
  tenantText: string,
  sessionText: string,
  acceptId: string,
): IngressOperations {
  const message = deriveIngressOperation(INGRESS_FAMILIES.accept, [
    tenantText,
    sessionText,
    acceptId,
  ])
  return {
    message,
    command: deriveIngressOperation(INGRESS_FAMILIES.accept, [
      tenantText,
      sessionText,
      `command:${acceptId}`,
    ]),
    withdrawal: withdrawalOf(message),
  }
}

/** What a command calls the operation it asks for, from the message operation alone: asked again it is the same one. */
export const commandControlOf = (message: string): string => `command:${message}`

export function withdrawalOf(message: SessionOperationId): SessionOperationId {
  return deriveIngressOperation(INGRESS_FAMILIES.withdraw, [message])
}
