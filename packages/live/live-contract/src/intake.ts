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

/** One entry of an input source: the text goes to the call, the whole entry with its original to the session spawned. */
export type IntakeEntry = Readonly<{ text: string; content?: IntakeContent }>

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

/** Session as the input sources need it: one entry as an input of the session, and a note that a source stopped. */
export type IntakeSessionPort = Readonly<{
  entry(
    input: Readonly<{ leg: LegRef; source: string; sequence: number; entry: IntakeEntry }>,
  ): Promise<IntakeDelivery>
  stopped(input: Readonly<{ leg: LegRef; source: string; reason: string }>): Promise<IntakeDelivery>
}>

const SOURCE_NAME = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/u

export const isIntakeSourceName = (name: string): boolean => SOURCE_NAME.test(name)

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string' && value !== ''

export function intakeSourceProblem(item: unknown): string | null {
  if (!isRecord(item)) return 'not an input source: no object'
  if (typeof item['name'] !== 'string' || !isIntakeSourceName(item['name']))
    return 'not an input source: name is not <domain>.<name>'
  if (!isText(item['label'])) return 'not an input source: label is no text'
  if (typeof item['enabled'] !== 'boolean') return 'not an input source: enabled is no boolean'
  return typeof item['start'] === 'function' ? null : 'not an input source: start is no function'
}

export function intakeEntryProblem(entry: unknown): string | null {
  if (!isRecord(entry)) return 'the entry is no object'
  if (!isText(entry['text'])) return 'the text of the entry is no text'
  const content = entry['content']
  if (content === undefined) return null
  if (!isRecord(content)) return 'the content of the entry is no reference'
  const texts = ['storage', 'key', 'mediaType', 'digest'].every(name => isText(content[name]))
  const bytes = content['bytes']
  return texts && typeof bytes === 'string' && /^(0|[1-9][0-9]*)$/u.test(bytes)
    ? null
    : 'the content of the entry is no reference'
}
