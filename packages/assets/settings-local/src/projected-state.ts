import {
  evaluateSettings,
  type SettingsDefinitionRef,
  type SettingsState,
  type SettingsTargetView,
  type SettingsUnsettledReason,
} from '@omne-harness/settings'
import type { StorageScope } from '@omne-harness/sql-contract'
import type { ReadPort } from '@omne-harness/sql-contract/worker'
import type { SettingsTargetProjection } from './projection.ts'
import { readStateRecord } from './records.ts'
import { equal } from './encoding.ts'
import { matchesSettingsSources } from './source-layout.ts'

/** What is stored does not stand under the projection; it is handed out as it is stored. */
export type UnsettledState = Readonly<{
  kind: 'rejected'
  reason: SettingsUnsettledReason
  stored: Readonly<{ definitionRef: SettingsDefinitionRef; state: SettingsState }>
}>

export function readProjectedSettingsState(
  port: ReadPort,
  scope: StorageScope,
  projection: SettingsTargetProjection,
): { view: SettingsTargetView; presence: 'absent' | 'present' } | UnsettledState {
  const { target, asset, enabled, definition, definitionRef, grants, sources } = projection
  const current = readStateRecord(port, scope, target)
  const state = current?.state ?? {
    revision: 0,
    sources: sources.map(({ sourceId: id }) => ({ id, values: [] })),
  }
  const fail = (reason: SettingsUnsettledReason): UnsettledState => ({
    kind: 'rejected',
    reason,
    stored: { definitionRef: current?.definitionRef ?? definitionRef, state },
  })
  if (current && !equal(current.definitionRef, definitionRef)) return fail('definition_changed')
  if (current && !matchesSettingsSources(current.sourceLayout, sources))
    return fail('basis_changed')
  if (evaluateSettings({ definition, sources: state.sources }).kind !== 'complete')
    return fail('incompatible')
  return {
    view: {
      target,
      ...(asset === undefined ? {} : { asset }),
      enabled,
      definition,
      definitionRef,
      grants,
      state,
      sources,
    },
    presence: current ? 'present' : 'absent',
  }
}
