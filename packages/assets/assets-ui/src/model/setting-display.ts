import type { SettingView } from '@omne-harness/assets-protocol'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { STATE_LABELS } from '@omne-harness/ui-kit'
import type { Row, Sent } from './settings-machine.ts'

type Layer = 'default' | 'organization' | 'tenant'
type Permission = Extract<SettingView, { kind: 'permission' }>
type Secret = Extract<SettingView, { kind: 'secret' }>
type Ordinary = Extract<SettingView, { kind: 'ordinary' }>

const SOURCE: Readonly<Record<Layer, string>> = {
  tenant: '',
  organization: '来自组织层',
  default: '',
}

const OFFICIAL_SECRET: Readonly<Record<Secret['official'], string>> = {
  unset: '',
  available: '没填时用部署配的',
  revoked: '部署配的那一把已吊销',
  unreadable: '读不出部署配的那一把',
}

export const LOCK_REASON: Readonly<
  Record<Extract<SettingView['editable'], { kind: 'no' }>['reason'], string>
> = {
  locked: '被上层锁定',
  'not-a-source': '这一层不能配这一项',
  'prohibited-above': '上层已经主动禁止',
}

export const SECRET_WORD: Readonly<Record<Secret['own'], string>> = {
  unset: STATE_LABELS.unset,
  available: STATE_LABELS.available,
  revoked: STATE_LABELS.revoked,
  unreadable: STATE_LABELS.unreadable,
}

/** A value as people read it: a text without quotes, a switch as 开 or 关, a number as written. */
export function plainValue(value: JsonValue): string {
  switch (value.kind) {
    case 'string':
      return value.value
    case 'boolean':
      return value.value ? '开' : '关'
    case 'number':
      return value.lexeme
    default:
      return writeJsonText(value)
  }
}

export function enumLabelOf(
  view: Ordinary,
  value: JsonValue,
): Readonly<{ title: string; description: string }> | undefined {
  const text = writeJsonText(value)
  return view.enumLabels?.find(label => writeJsonText(label.value) === text)
}

export function ordinaryValue(view: Ordinary, value: JsonValue): string {
  const named = enumLabelOf(view, value)?.title
  if (named !== undefined) return named
  const plain = plainValue(value)
  return value.kind === 'number' && view.unit !== undefined ? `${plain} ${view.unit}` : plain
}

export const choiceLabel = (view: Permission, value: string): string =>
  view.choices.find(choice => choice.value === value)?.label ?? value

function permissionBlocked(view: Permission): string | null {
  const effective = view.effective
  if (effective.kind === 'value') return null
  if (effective.kind === 'prohibited')
    return `被${effective.by === 'organization' ? '组织' : '租户'}主动禁止`
  return '上层允许的档位是空的，什么都不允许'
}

const PERMISSION_KEYS = ['pick', 'allowedSet']

const keysOf = (value: JsonValue | undefined): readonly string[] =>
  value?.kind === 'object' ? value.entries.map(entry => entry.key) : []

export function waitsToReadAsPermission(view: SettingView): boolean {
  if (view.kind !== 'ordinary') return false
  const properties = keysOf(
    view.valueSchema.kind === 'object'
      ? view.valueSchema.entries.find(entry => entry.key === 'properties')?.value
      : undefined,
  )
  return PERMISSION_KEYS.every(key => properties.includes(key))
}

const memberOf = (value: JsonValue | undefined, key: string): JsonValue | undefined =>
  value?.kind === 'object' ? value.entries.find(entry => entry.key === key)?.value : undefined

export function willTakePick(view: SettingView, pick: string): boolean {
  if (view.kind !== 'ordinary') return false
  const forms = memberOf(memberOf(memberOf(view.valueSchema, 'properties'), 'pick'), 'anyOf')
  return (
    forms?.kind === 'array' &&
    forms.items.some(form => {
      const picks = memberOf(form, 'enum')
      return (
        picks?.kind === 'array' &&
        picks.items.some(each => each.kind === 'string' && each.value === pick)
      )
    })
  )
}

export const secretWordShown = (view: Secret): boolean =>
  view.own !== 'unset' || view.official !== 'available'

/** The line under the control: where the value in effect comes from. */
export function sourceLine(view: SettingView): string {
  switch (view.kind) {
    case 'permission':
      return view.effective.kind === 'value'
        ? SOURCE[view.effective.source]
        : (permissionBlocked(view) ?? '')
    case 'ordinary':
      return view.effective.source === null ? '' : SOURCE[view.effective.source]
    case 'secret':
      return view.own === 'unset' ? OFFICIAL_SECRET[view.official] : ''
  }
}

/** The value in effect as a read-only control shows it. */
export function shownValue(view: SettingView): string {
  switch (view.kind) {
    case 'permission':
      return view.effective.kind === 'value'
        ? choiceLabel(view, view.effective.value)
        : (permissionBlocked(view) ?? '')
    case 'ordinary':
      return view.effective.value.kind === 'set'
        ? ordinaryValue(view, view.effective.value.value)
        : '没有值'
    case 'secret':
      return SECRET_WORD[view.own]
  }
}

function effectivePick(view: SettingView): string | null {
  if (view.kind === 'permission')
    return view.effective.kind === 'value' ? view.effective.value : null
  if (view.kind !== 'ordinary' || view.effective.value.kind !== 'set') return null
  const value = view.effective.value.value
  return value.kind === 'string' ? value.value : null
}

/** The write this row still answers for: in flight, unknown, or written and being read again. */
export function heldSent(row: Row): Sent | null {
  const write = row.write
  if (write.kind === 'submitting' || write.kind === 'unknown') return write.sent
  return write.kind === 'succeeded' && row.read.kind === 'reading' ? write.sent : null
}

function pickOf(sent: Sent): string | null {
  const request = sent.request
  if (request.kind === 'set') return request.pick
  return request.kind === 'set-value' && request.value.kind === 'string'
    ? request.value.value
    : null
}

/** The pick a choice control shows: the one sent while the row answers for it, else the one in effect. */
export function shownPick(row: Row): string | null {
  const sent = heldSent(row)
  const pick = sent === null ? null : pickOf(sent)
  return pick ?? effectivePick(row.view)
}

/** A write is waiting on this row: sent and not answered, being recognized, or written and read again. */
export function waiting(row: Row): boolean {
  const write = row.write
  if (write.kind === 'unknown') return write.confirming
  return heldSent(row) !== null
}

export function effectiveSwitch(view: SettingView): boolean | null {
  if (view.kind !== 'ordinary' || view.effective.value.kind !== 'set') return null
  const value = view.effective.value.value
  return value.kind === 'boolean' ? value.value : null
}

export function sentValue(row: Row): JsonValue | null {
  const request = heldSent(row)?.request
  return request?.kind === 'set-value' ? request.value : null
}

export function shownSwitch(row: Row): boolean | null {
  const sent = sentValue(row)
  return sent?.kind === 'boolean' ? sent.value : effectiveSwitch(row.view)
}

export function effectiveText(view: SettingView): string | null {
  if (view.kind !== 'ordinary' || view.effective.value.kind !== 'set') return null
  const value = view.effective.value.value
  return value.kind === 'string' ? value.value : null
}

const LEAD_MOST = 60

export function leadOf(purpose: string): Readonly<{ lead: string; rest: string }> {
  const end = purpose.indexOf('。') + 1
  if (purpose.length <= LEAD_MOST || end === 0) return { lead: purpose, rest: '' }
  return { lead: purpose.slice(0, end), rest: purpose.slice(end).trim() }
}
