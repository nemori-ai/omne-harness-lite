import { writeJsonText } from '@omne-harness/json-text'
import type { DeclarationChange, WorkSnapshot } from './values.ts'

/** One item of one declaration of settings, as another domain names it. */
export type SettingName = Readonly<{ providerId: string; definitionId: string; itemId: string }>

const PREFIX = 'setting:'
export const settingItem = ({ providerId, definitionId, itemId }: SettingName): string =>
  `${PREFIX}${JSON.stringify([providerId, definitionId, itemId])}`

type Declared = Extract<DeclarationChange, { kind: 'declaration' }>

/** What was set for this work thread alone, as plain JSON. Undefined: nothing, or it was cleared, and the tenant's value holds. */
export function threadSetting(snapshot: Pick<WorkSnapshot, 'changes'>, name: SettingName): unknown {
  const item = settingItem(name)
  const last = snapshot.changes?.findLast(
    (change): change is Declared => change.kind === 'declaration' && change.item === item,
  )
  return last?.value == null ? undefined : (JSON.parse(writeJsonText(last.value)) as unknown)
}
