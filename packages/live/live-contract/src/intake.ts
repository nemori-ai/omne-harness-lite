import type { Unavailable } from './legs.ts'
import type { LegRef, SessionId, TenantId } from './values.ts'

export const LIVE_INTAKE_SOURCES_POINT = 'live.intake-sources'

export type IntakeContent = Readonly<{
  storage: string
  key: string
  mediaType: string
  bytes: string
  digest: string
}>

export const INTAKE_CONTENTS_MOST = 8
export const INTAKE_CARRY = 1

/** One entry of an input source: the text goes to the call unless quiet is true, the originals with the session's next handing; wake hands them now. */
export type IntakeEntry = Readonly<{
  text: string
  contents?: readonly IntakeContent[]
  wake?: boolean
  quiet?: boolean
}>

export type IntakeHost = Readonly<{
  tenant: TenantId
  session: SessionId
  member: string
  /** The member who pressed call, acting for the tenant: what the source does, it does in their name. */
  principal: unknown
  emit(entry: IntakeEntry): void
  /** The source cannot go on in this call: the host stops it and writes why in the session. */
  fail(reason: string): void
}>

export type IntakeStop = () => unknown

/** One item of the point `live.intake-sources`. A start a plugin put answers a promise; the host awaits each call. */
export type IntakeSource = Readonly<{
  name: string
  label: string
  enabled: boolean
  carry?: number
  start(host: IntakeHost): IntakeStop | Promise<IntakeStop>
}>

export type IntakeListing =
  | Readonly<{
      kind: 'read'
      items: ReadonlyMap<string, IntakeSource>
      conflicts: readonly string[]
    }>
  | Unavailable

export type IntakeSourceView =
  | Readonly<{ source: string; label: string; default: boolean; on: boolean }>
  | Readonly<{ source: string; conflict: true }>

export type IntakeSourcesReply =
  | Readonly<{ kind: 'sources'; sources: readonly IntakeSourceView[] }>
  | Unavailable
export type IntakeSwitchReply =
  | Readonly<{ kind: 'source'; view: IntakeSourceView }>
  | Readonly<{ kind: 'not-found' }>
  | Unavailable

/** The input sources of a session as the device reaches them: which there are now, and one switched in a call. */
export interface LiveIntake {
  sources(input: Readonly<{ tenant: TenantId; session: SessionId }>): Promise<IntakeSourcesReply>
  switch(
    input: Readonly<{ tenant: TenantId; leg: LegRef; source: string; on: boolean }>,
  ): Promise<IntakeSwitchReply>
}

export type IntakeDelivery = 'accepted' | 'refused' | 'unknown'

export type IntakeGive = Readonly<{
  tenant: TenantId
  session: SessionId
  source: string
  member: string
  entry: unknown
  request: string
}>

export type IntakeGiven =
  | Readonly<{ kind: 'accepted' }>
  | Readonly<{ kind: 'refused'; why: 'no-call' | 'source-off' | 'invalid'; detail: string }>
  | Readonly<{ kind: 'too-fast'; waitMs: number }>
  | Readonly<{ kind: 'unknown' }>
  | Unavailable

/** Session as the input sources need it: one entry as an input of the front of the call, and a note to the session that a source stopped. */
export type IntakeSessionPort = Readonly<{
  entry(
    input: Readonly<{
      leg: LegRef
      front: string
      source: string
      sequence: number
      carry: number
      entry: IntakeEntry
    }>,
  ): Promise<IntakeDelivery>
  stopped(input: Readonly<{ leg: LegRef; source: string; reason: string }>): Promise<IntakeDelivery>
}>

const SOURCE_NAME = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/u

export const isIntakeSourceName = (name: string): boolean => SOURCE_NAME.test(name)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''
const isCarry = (value: unknown): boolean =>
  value === undefined || (Number.isSafeInteger(value) && Number(value) >= 1)

export function intakeSourceProblem(item: unknown): string | null {
  if (!isRecord(item)) return 'not an input source: no object'
  if (typeof item['name'] !== 'string' || !isIntakeSourceName(item['name']))
    return 'not an input source: name is not <domain>.<name>'
  if (!isText(item['label'])) return 'not an input source: label is no text'
  if (typeof item['enabled'] !== 'boolean') return 'not an input source: enabled is no boolean'
  if (!isCarry(item['carry'])) return 'not an input source: carry is no whole number from 1 up'
  return typeof item['start'] === 'function' ? null : 'not an input source: start is no function'
}

const isReference = (value: unknown): boolean =>
  isRecord(value) &&
  ['storage', 'key', 'mediaType', 'digest'].every(name => isText(value[name])) &&
  typeof value['bytes'] === 'string' &&
  /^(0|[1-9][0-9]*)$/u.test(value['bytes'])

export function intakeEntryProblem(entry: unknown): string | null {
  if (!isRecord(entry)) return 'the entry is no object'
  if (typeof entry['text'] !== 'string') return 'the text of the entry is no text'
  if ('content' in entry)
    return 'the entry names content; an entry names contents, a list of references'
  const contents = entry['contents'] ?? []
  if (!Array.isArray(contents)) return 'the contents of the entry are no list'
  if (contents.length > INTAKE_CONTENTS_MOST)
    return `the entry has ${String(contents.length)} contents; it may have at most ${String(INTAKE_CONTENTS_MOST)}`
  const wrong = contents.findIndex(content => !isReference(content))
  if (wrong >= 0) return `content ${String(wrong + 1)} of the entry is no reference`
  if (entry['wake'] !== undefined && typeof entry['wake'] !== 'boolean')
    return 'wake of the entry is no boolean'
  if (entry['quiet'] !== undefined && typeof entry['quiet'] !== 'boolean')
    return 'quiet of the entry is no boolean'
  return entry['text'] === '' && contents.length === 0
    ? 'the entry has neither text nor contents'
    : null
}
