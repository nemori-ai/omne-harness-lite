import type { BlockRead } from '@omne-harness/ui-kit'
import type { ReactNode } from 'react'
import type { PreferencesDriver } from '../model/preferences-driver.ts'
import type { Pane, Read, State } from '../model/preferences-machine.ts'
import type { Reader } from '@omne-harness/shell-contract'
import type { SessionTitles } from '../model/sessions.ts'
import type { ObjectPickerSubject } from '../points.ts'

/** How a source's picker is drawn; `none` is drawn when the source put no picker. */
export type ObjectPicker = (
  source: string,
  subject: ObjectPickerSubject,
  none: () => ReactNode,
) => ReactNode

export type PaneProps = Readonly<{
  driver: PreferencesDriver
  state: State
  /** The tenant as the shell gives it, for a picker. */
  tenant: string
  picker: ObjectPicker
  /** Where the titles of the tenant's sessions are read; absent: a session is named only as one. */
  titles?: Reader<SessionTitles> | undefined
}>

export const PANE_LABELS: Readonly<Record<Pane, string>> = {
  subscriptions: '订阅',
  strategy: '提醒',
  destinations: '去处',
}

const UNREADABLE = '稍后再试'

/** One pane's read as the shared read block takes it: the last value stays on screen while it is read again. */
export function blockReadOf<T>(read: Read<T>): BlockRead<T> {
  if (read.value !== null && read.status !== 'unreadable')
    return { kind: 'read', value: read.value }
  if (read.status === 'unreadable') return { kind: 'unreadable', tone: 'caution', text: UNREADABLE }
  return { kind: 'reading' }
}
