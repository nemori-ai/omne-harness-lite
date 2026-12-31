import { succeed, type Outcome } from '@omne-harness/operation-result'
import { parseMessageId, type MessageId } from '@omne-harness/message'
import {
  OWN_CHANGES,
  type ChainBasis,
  type ContinuedCall,
  type LayerMark,
  type OwnChange,
  type PlacedMark,
  type WirePrefix,
} from './cache-account.ts'
import { decodeModelCallId } from './identity-values.ts'
import { rejected } from './input-tree.ts'
import type { ModelInputRejection } from './judge-request.ts'
import type { Adoption } from './root.ts'

type Checked<T> = Outcome<T, ModelInputRejection>
type Closed = (
  value: unknown,
  keys: readonly string[],
  field: string,
  optional?: readonly string[],
) => Checked<Record<string, unknown>>
/** The two checks of the request judge this one is built on; the judge hands them in. */
export type ShapeKit = Readonly<{
  closed: Closed
  adoption: (value: unknown, field: string) => Checked<Adoption>
}>

const DIGEST = /^[0-9a-f]{64}$/u
const DECIMAL = /^(0|[1-9][0-9]*)$/u
const MAX_MARKS = 16

const count = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0
const digest = (value: unknown): value is string => typeof value === 'string' && DIGEST.test(value)
const decimal = (value: unknown): value is string =>
  typeof value === 'string' && DECIMAL.test(value)
const optional = <T>(value: unknown, is: (given: unknown) => given is T): value is T | null =>
  value === null || is(value)
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0

function layer(closed: Closed, value: unknown, field: string): Checked<LayerMark> {
  const record = closed(value, ['blocks', 'digest'], field)
  if ('failure' in record) return record
  const { blocks, digest: of } = record.ok
  return count(blocks) && digest(of) ? succeed({ blocks, digest: of }) : rejected(field, 'value')
}

function mark(closed: Closed, value: unknown, field: string): Checked<PlacedMark> {
  const record = closed(value, ['at', 'digest', 'lifetime'], field)
  if ('failure' in record) return record
  const { at, digest: of, lifetime } = record.ok
  return count(at) && digest(of) && optional(lifetime, decimal)
    ? succeed({ at, digest: of, lifetime })
    : rejected(field, 'value')
}

function prefix(closed: Closed, value: unknown, field: string): Checked<WirePrefix> {
  const record = closed(value, ['blocks', 'whole', 'tools', 'system', 'marks', 'bytes'], field)
  if ('failure' in record) return record
  const { blocks, whole, bytes } = record.ok
  const tools = layer(closed, record.ok.tools, `${field}/tools`)
  if ('failure' in tools) return tools
  const system = layer(closed, record.ok.system, `${field}/system`)
  if ('failure' in system) return system
  const given = record.ok.marks
  if (!Array.isArray(given) || given.length > MAX_MARKS) return rejected(`${field}/marks`, 'value')
  const marks: PlacedMark[] = []
  for (const [index, item] of given.entries()) {
    const judged = mark(closed, item, `${field}/marks/${String(index)}`)
    if ('failure' in judged) return judged
    marks.push(judged.ok)
  }
  if (!count(blocks) || !digest(whole) || !decimal(bytes)) return rejected(field, 'value')
  return succeed({ blocks, whole, tools: tools.ok, system: system.ok, marks, bytes })
}

const KNOWN_OWN_CHANGES: ReadonlySet<unknown> = new Set(OWN_CHANGES)
const ownChanges = (value: unknown): value is readonly OwnChange[] =>
  Array.isArray(value) &&
  value.length <= OWN_CHANGES.length &&
  value.every(change => KNOWN_OWN_CHANGES.has(change))

function continuedCall(closed: Closed, value: unknown, field: string): Checked<ContinuedCall> {
  const keys = ['call', 'cached', 'total', 'bytes', 'lifetime', 'at']
  const record = closed(value, keys, field, ['own', 'effort', 'unaccepted'])
  if ('failure' in record) return record
  const call = decodeModelCallId(record.ok.call)
  const { cached, total, bytes, lifetime, at, own, effort, unaccepted } = record.ok
  const sound =
    optional(cached, decimal) &&
    optional(total, decimal) &&
    decimal(bytes) &&
    optional(lifetime, decimal) &&
    optional(at, text) &&
    (effort === undefined || optional(effort, text))
  if (!('ok' in call) || !sound) return rejected(field, 'value')
  if (own !== undefined && !ownChanges(own)) return rejected(`${field}/own`, 'value')
  const left = unaccepted === undefined ? undefined : messageIds(unaccepted, `${field}/unaccepted`)
  if (left !== undefined && 'failure' in left) return left
  return succeed({
    call: call.ok,
    cached,
    total,
    bytes,
    lifetime,
    at,
    ...(own === undefined ? {} : { own: [...own] }),
    ...(effort === undefined ? {} : { effort }),
    ...(left === undefined ? {} : { unaccepted: left.ok }),
  })
}

/** What a fixed request carries of the call it continues: read once, by its caller, when it was fixed. */
export function chainBasis(kit: ShapeKit, value: unknown, field: string): Checked<ChainBasis> {
  const { closed, adoption } = kit
  const head = closed(value, ['kind'], field, [
    'supplier',
    'prefix',
    'continued',
    'unaccepted',
    'requestBytes',
  ])
  if ('failure' in head) return head
  if (head.ok.kind === 'unreadable')
    return Object.keys(head.ok).length === 1
      ? succeed({ kind: 'unreadable' })
      : rejected(field, 'unknown-field')
  if (head.ok.kind !== 'known') return rejected(`${field}/kind`, 'value')
  const supplier = adoption(head.ok.supplier, `${field}/supplier`)
  if ('failure' in supplier) return supplier
  const read = prefix(closed, head.ok.prefix, `${field}/prefix`)
  if ('failure' in read) return read
  const continued = continuedCall(closed, head.ok.continued, `${field}/continued`)
  if ('failure' in continued) return continued
  const { requestBytes } = head.ok
  if (requestBytes !== undefined && !decimal(requestBytes))
    return rejected(`${field}/requestBytes`, 'value')
  const known = {
    kind: 'known',
    supplier: supplier.ok,
    prefix: read.ok,
    continued: continued.ok,
    ...(requestBytes === undefined ? {} : { requestBytes }),
  } as const
  if (!Object.hasOwn(head.ok, 'unaccepted')) return succeed(known)
  const unaccepted = messageIds(head.ok['unaccepted'], `${field}/unaccepted`)
  return 'failure' in unaccepted ? unaccepted : succeed({ ...known, unaccepted: unaccepted.ok })
}

function messageIds(value: unknown, field: string): Checked<readonly MessageId[]> {
  if (!Array.isArray(value) || value.length === 0) return rejected(field, 'value')
  const items: readonly unknown[] = value
  const ids: MessageId[] = []
  for (const item of items) {
    const parsed = typeof item === 'string' ? parseMessageId(item) : null
    if (parsed === null || !parsed.ok || ids.includes(parsed.value)) return rejected(field, 'value')
    ids.push(parsed.value)
  }
  return succeed(ids)
}
