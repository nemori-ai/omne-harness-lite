import { objectText, oncePerLasting } from '@omne-harness/canonical-json/record'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  isReplayTag,
  type AssistantMessage,
  type Message,
  type MessageId,
} from '@omne-harness/message'
import type {
  ForeignThinking,
  ReplayDeclaration,
  ReplayDiagnostic,
  ReplayOmission,
  ReplayProjection,
  ReplayProjectionInput,
  ReplayTreatment,
} from './profile.ts'
import type { ModelFailure } from './result.ts'
import { equalityDigest } from './equality-digest.ts'
import { decodeModelCallId } from './identity-values.ts'
import { isJudgedMessage } from './judged-messages.ts'
import type { ModelCallId } from './root.ts'

const FOREIGN_THINKING: readonly ForeignThinking[] = ['omit', 'text', 'adapter']

function isForeignThinking(value: unknown): value is ForeignThinking {
  return FOREIGN_THINKING.some(item => item === value)
}

function invalid(index: number, reason: string) {
  return fail({ kind: 'invalid', field: `suppliers[${index}].replay`, reason } as const)
}

const REPLAY_KEYS: ReadonlySet<PropertyKey> = new Set(['produces', 'accepts', 'foreignThinking'])

type DeclaredReplay = Readonly<{ produces?: unknown; accepts?: unknown; foreignThinking?: unknown }>

function ownData(raw: object, key: PropertyKey): { value: unknown } | undefined {
  const descriptor = Reflect.getOwnPropertyDescriptor(raw, key)
  if (descriptor === undefined || descriptor.enumerable !== true) return undefined
  return 'value' in descriptor ? { value: descriptor.value } : undefined
}

function readDeclared(raw: unknown): DeclaredReplay | undefined {
  if (raw === undefined) return {}
  if (raw === null) return undefined
  const proto: unknown = Object.getPrototypeOf(raw)
  if (proto !== Object.prototype && proto !== null) return undefined
  const read: Record<string, unknown> = {}
  for (const key of Reflect.ownKeys(raw)) {
    const field = REPLAY_KEYS.has(key) ? ownData(raw, key) : undefined
    if (field === undefined) return undefined
    read[String(key)] = field.value
  }
  return read
}

function readItems(raw: readonly unknown[]): unknown[] | undefined {
  const items: unknown[] = []
  for (let position = 0; position < raw.length; position += 1) {
    const item = ownData(raw, position)
    if (item === undefined) return undefined
    items.push(item.value)
  }
  return items
}

function isOptionalText(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string'
}

function isOptionalArray(value: unknown): value is readonly unknown[] | undefined {
  return value === undefined || Array.isArray(value)
}

function checkTags(produces: string, accepts: readonly unknown[] | undefined): string[] | string {
  if (!isReplayTag(produces)) return 'produces'
  if (accepts === undefined || !accepts.every(isReplayTag)) return 'accepts'
  if (new Set(accepts).size !== accepts.length) return 'accepts-duplicate'
  return accepts.includes(produces) ? [...accepts] : 'accepts-lacks-produces'
}

export function judgeReplayDeclaration(
  supplier: Readonly<{ provider: string; model: string; replay?: unknown }>,
  index: number,
): Outcome<ReplayDeclaration, Extract<ModelFailure, { kind: 'invalid' }>> {
  const declared = readDeclared(supplier.replay)
  if (declared === undefined) return invalid(index, 'replay')
  if (!isOptionalText(declared.produces)) return invalid(index, 'produces')
  if (!isOptionalArray(declared.accepts)) return invalid(index, 'accepts')
  const produces = declared.produces ?? `${supplier.provider}/${supplier.model}`
  const accepts = declared.accepts === undefined ? [produces] : readItems(declared.accepts)
  const tags = checkTags(produces, accepts)
  if (typeof tags === 'string') return invalid(index, tags)
  const foreignThinking = declared.foreignThinking === undefined ? 'omit' : declared.foreignThinking
  if (!isForeignThinking(foreignThinking)) return invalid(index, 'foreign-thinking')
  return succeed(Object.freeze({ produces, accepts: Object.freeze(tags), foreignThinking }))
}

export function projectReplay(input: ReplayProjectionInput): ReplayProjection {
  const accepted: ReadonlySet<string> = new Set(input.declaration.accepts)
  const treatments: ReplayTreatment[] = []
  const diagnostics: ReplayDiagnostic[] = []
  const prefix = createPrefix(input)
  input.messages.forEach((message, index) => {
    if (message.role === 'assistant') {
      const omission = omissionOf(message, input, accepted, prefix.current())
      const treatment = treat(message, index, omission === null, input.declaration.foreignThinking)
      treatments.push(treatment)
      const diagnostic =
        omission === null || omission === 'off' ? null : diagnose(message, omission)
      if (diagnostic !== null) diagnostics.push(diagnostic)
      prefix.add(message, treatment.continuable)
    } else prefix.add(message, null)
  })
  return Object.freeze({
    treatments: Object.freeze(treatments),
    diagnostics: Object.freeze(diagnostics),
    prefix: prefix.current(),
  })
}

// T1: the first rule that holds decides; null carries the state.
function omissionOf(
  message: AssistantMessage,
  input: ReplayProjectionInput,
  accepted: ReadonlySet<string>,
  prefix: string,
): ReplayOmission | 'off' | null {
  const { replay } = message
  if (input.off) return 'off'
  if (replay === undefined || !accepted.has(replay.scope)) return 'scope'
  if (!input.formats.has(replay.format)) return 'format'
  if (input.unaccepted.has(message.id)) return 'unaccepted'
  if (input.binding === 'none') return null
  if (replay.prefix === undefined) return 'no-prefix'
  return changedPart(replay.prefix, prefix)
}

const PARTS = [
  ['h', 'prefix-history'],
  ['s', 'prefix-system'],
  ['t', 'prefix-tools'],
  ['p', 'prefix-projection'],
] as const

function changedPart(recorded: string, current: string): ReplayOmission | null {
  const was = new Map(recorded.split('.').map(part => [part.slice(0, 1), part]))
  const now = new Map(current.split('.').map(part => [part.slice(0, 1), part]))
  for (const [key, reason] of PARTS) if (was.get(key) !== now.get(key)) return reason
  return null
}

type After = WeakMap<Message, Map<string, string>>
const historyAfter: After = new WeakMap()
const projectionAfter: After = new WeakMap()

/** What `step` comes to after a message, worked out once for one that never changes. */
function after(kept: After, message: Message, key: string, step: () => string): string {
  if (!isJudgedMessage(message)) return step()
  let known = kept.get(message)
  if (known === undefined) {
    known = new Map()
    kept.set(message, known)
  }
  let next = known.get(key)
  if (next === undefined) {
    next = step()
    known.set(key, next)
  }
  return next
}

function leftOut(message: Message, omitted: ReplayProjectionInput['omitted']): readonly number[] {
  if (omitted === undefined) return []
  return message.blocks.flatMap((block, index) => (omitted(block) ? [index] : []))
}

function nextHistory(history: string, message: Message, out: readonly number[]): string {
  const key = out.length === 0 ? history : `${history}|${out.join(',')}`
  return after(historyAfter, message, key, () =>
    digest(out.length === 0 ? [history, message] : [history, message, out]),
  )
}

const nextProjection = (projection: string, message: Message, carried: boolean): string =>
  after(projectionAfter, message, `${projection}|${String(carried)}`, () =>
    digest([projection, message.id, carried]),
  )

function createPrefix(input: ReplayProjectionInput) {
  let history = digest(['history'])
  let projection = digest(['projection'])
  const fixed = `s:${digest(input.system)}.t:${digest(input.tools)}`
  return {
    current: () => `h:${history}.${fixed}.p:${projection}`,
    add(message: Message, carried: boolean | null) {
      history = nextHistory(history, message, leftOut(message, input.omitted))
      if (carried !== null) projection = nextProjection(projection, message, carried)
    },
  }
}

function canonical(value: unknown): string {
  if (value === null || value === undefined) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null'
  if (typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) {
    let out = '['
    for (let index = 0; index < value.length; index += 1) {
      if (index > 0) out += ','
      out += canonical(value[index])
    }
    return `${out}]`
  }
  if (typeof value === 'object')
    return objectText(value, member => (member === undefined ? undefined : canonical(member)))
  return 'null'
}

const digest = oncePerLasting(value => equalityDigest(canonical(value)))

function treat(
  message: AssistantMessage,
  index: number,
  continuable: boolean,
  foreignThinking: ForeignThinking,
): ReplayTreatment {
  const at = message.replay?.at ?? []
  const identity = { index, message: message.id }
  return continuable
    ? Object.freeze({ ...identity, continuable: true, carry: at, thinking: 'native' })
    : Object.freeze({ ...identity, continuable: false, omit: at, thinking: foreignThinking })
}

function diagnose(message: AssistantMessage, reason: ReplayOmission): ReplayDiagnostic | null {
  const { replay } = message
  if (replay === undefined || replay.at.length === 0) return null
  return Object.freeze({
    message: message.id,
    scope: replay.scope,
    format: replay.format,
    omittedParts: replay.at.length,
    reason,
  })
}

export function continuedMessages(projection: ReplayProjection): ReadonlySet<MessageId> {
  return new Set(projection.treatments.filter(item => item.continuable).map(item => item.message))
}

/** The call a reply names in its replay mark: the one whose output its reasoning state is metered by. */
export function replaySourceCall(message: Message): ModelCallId | null {
  if (message.role !== 'assistant' || message.replay?.call === undefined) return null
  const decoded = decodeModelCallId(message.replay.call)
  return 'ok' in decoded ? decoded.ok : null
}
