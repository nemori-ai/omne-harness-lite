import { judgeJsonValue, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolAvailability, ToolCommandReleaseDetail } from './definitions.ts'
import type { Access } from './identity.ts'

export type ReleaseRow = Readonly<{ label: string; value: string | readonly string[] }>

/** What the implementer's function gives back for one call. */
export type ReleaseDescription = Readonly<{ rows: readonly ReleaseRow[]; typed?: JsonValue }>

/** `signal` belongs to this one description: what the host attached to it for reading is gone once
 * it aborts, at the end of the description or at its time limit. */
export type ToolReleaseDescriber<A> = (
  input: Readonly<{ principal: unknown; tenant: TenantId; arguments: A; signal: AbortSignal }>,
) => Promise<ReleaseDescription>

export type ReleaseDetail = Readonly<{
  rows: readonly [ReleaseRow, ...ReleaseRow[]]
  typed?: Readonly<{ kind: string; value: string }>
}>

export type ReleaseTarget = Readonly<{ key: string; rows: readonly [ReleaseRow, ...ReleaseRow[]] }>

/** `none`: the call lands on no target, and is judged as any other. `unavailable` with `later`: the same call may be
 *  read when it is asked again; without it, asking again gives the same. */
export type ReleaseTargetReading =
  | (Readonly<{ kind: 'target' }> & ReleaseTarget)
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'unavailable'; reason: string; later?: true }>

export type ToolReleaseTargeter<A> = (
  input: Readonly<{ principal: unknown; tenant: TenantId; arguments: A; signal: AbortSignal }>,
) => Promise<ReleaseTargetReading>

export type ReleaseDetailAnswer =
  | (Readonly<{ kind: 'detail' }> & ReleaseDetail)
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

export interface ToolReleaseDetails<P> {
  describe(
    input: Access<P> &
      Readonly<{
        availability: Extract<ToolAvailability, { kind: 'available' }>
        command: string | null
        effectiveArguments: string
      }>,
  ): Promise<ReleaseDetailAnswer>
  readonly target?: (
    input: Parameters<ToolReleaseDetails<P>['describe']>[0],
  ) => Promise<ReleaseTargetReading>
}

export type ReleaseDetailPolicy = Readonly<{
  timeoutMs: number
  maxRows: number
  maxLabel: number
  maxText: number
  maxItems: number
  maxItem: number
  maxTypedBytes: number
}>

export const DEFAULT_RELEASE_DETAIL_POLICY: ReleaseDetailPolicy = Object.freeze({
  timeoutMs: 2000,
  maxRows: 24,
  maxLabel: 40,
  maxText: 500,
  maxItems: 12,
  maxItem: 200,
  maxTypedBytes: 16 * 1024,
})

const MAX_TARGET_KEY = 2048

const codePoints = (value: string) => [...value].length

/** A list as rows a card takes: nothing of it is left out, and what is cut of one entry says how long it was. */
export function releaseRowsOf(
  label: string,
  entries: readonly string[],
  { maxItems, maxItem }: ReleaseDetailPolicy = DEFAULT_RELEASE_DETAIL_POLICY,
): readonly ReleaseRow[] {
  const cut = (entry: string) => {
    const length = codePoints(entry)
    if (length <= maxItem) return entry
    const end = `…（共 ${String(length)} 字）`
    return `${[...entry].slice(0, maxItem - codePoints(end)).join('')}${end}`
  }
  if (entries.length <= maxItems) return [{ label, value: entries.map(cut) }]
  return Array.from({ length: Math.ceil(entries.length / maxItems) }, (_, at) => {
    const from = at * maxItems
    const part = entries.slice(from, from + maxItems).map(cut)
    return { label: `${label} ${String(from + 1)} 到 ${String(from + part.length)}`, value: part }
  })
}
const fits = (value: unknown, max: number): value is string =>
  typeof value === 'string' &&
  value.isWellFormed() &&
  value.trim() !== '' &&
  codePoints(value) <= max

function shownOf(shown: unknown, policy: ReleaseDetailPolicy): ReleaseRow['value'] | undefined {
  if (typeof shown === 'string') return fits(shown, policy.maxText) ? shown : undefined
  if (!Array.isArray(shown) || shown.length === 0 || shown.length > policy.maxItems)
    return undefined
  return shown.every(entry => fits(entry, policy.maxItem))
    ? Object.freeze([...shown] as string[])
    : undefined
}

function rowOf(value: unknown, policy: ReleaseDetailPolicy): ReleaseRow | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { label, value: shown, ...rest } = value as Record<string, unknown>
  if (Object.keys(rest).length > 0 || !fits(label, policy.maxLabel)) return undefined
  const read = shownOf(shown, policy)
  return read === undefined ? undefined : { label, value: read }
}

function rowsOf(
  rows: unknown,
  policy: ReleaseDetailPolicy,
): Outcome<ReleaseDetail['rows'], string> {
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > policy.maxRows) return fail('rows')
  const read = rows.map(row => rowOf(row, policy))
  return read.some(row => row === undefined)
    ? fail('row')
    : succeed(Object.freeze(read) as ReleaseDetail['rows'])
}

function typedOf(
  typed: unknown,
  declared: ToolCommandReleaseDetail,
  policy: ReleaseDetailPolicy,
): Outcome<NonNullable<ReleaseDetail['typed']>, string> {
  const tree = judgeJsonValue(typed)
  if (!('ok' in tree)) return fail('typed-not-json')
  const text = writeJsonText(tree.ok)
  return new TextEncoder().encode(text).byteLength > policy.maxTypedBytes
    ? fail('typed-too-large')
    : succeed({ kind: declared.kind, value: text })
}

/** Checks a description against the declaration of its command and the budget, shape and size only. */
export function judgeReleaseDescription(
  value: unknown,
  declared: ToolCommandReleaseDetail | undefined,
  policy: ReleaseDetailPolicy,
): Outcome<ReleaseDetail, string> {
  if (typeof value !== 'object' || value === null) return fail('not-an-object')
  const { rows, typed, ...rest } = value as Record<string, unknown>
  if (Object.keys(rest).length > 0) return fail('unknown-field')
  const kept = rowsOf(rows, policy)
  if ('failure' in kept) return kept
  if ((typed === undefined) !== (declared === undefined)) return fail('typed-undeclared')
  if (typed === undefined || declared === undefined) return succeed({ rows: kept.ok })
  const read = typedOf(typed, declared, policy)
  return 'failure' in read ? read : succeed({ rows: kept.ok, typed: read.ok })
}

function unreadTargetOf(
  { reason, later, ...more }: Record<string, unknown>,
  policy: ReleaseDetailPolicy,
): Outcome<ReleaseTargetReading, string> {
  if (Object.keys(more).length > 0) return fail('unknown-field')
  if (later !== undefined && later !== true) return fail('later')
  if (!fits(reason, policy.maxText)) return fail('reason')
  return succeed({ kind: 'unavailable', reason, ...(later === true ? { later } : {}) })
}

export function judgeReleaseTarget(
  value: unknown,
  policy: ReleaseDetailPolicy,
): Outcome<ReleaseTargetReading, string> {
  if (typeof value !== 'object' || value === null) return fail('not-an-object')
  const { kind, ...rest } = value as Record<string, unknown>
  if (kind === 'none')
    return Object.keys(rest).length === 0 ? succeed({ kind }) : fail('unknown-field')
  if (kind === 'unavailable') return unreadTargetOf(rest, policy)
  if (kind !== 'target') return fail('kind')
  const { key, rows, ...more } = rest
  if (Object.keys(more).length > 0) return fail('unknown-field')
  if (!fits(key, MAX_TARGET_KEY)) return fail('key')
  const kept = rowsOf(rows, policy)
  return 'failure' in kept ? kept : succeed({ kind, key, rows: kept.ok })
}
