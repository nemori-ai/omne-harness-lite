import { valueValidator } from './definition.ts'
import { evaluateSettings, type SettingsEvaluationResult } from './evaluation.ts'
import type { SettingDefinitions, SettingItem, SettingSource } from './schema.ts'

export const SESSION_LAYER = 'session'

/** What a session holds counts where the declaration lets a session have its own and still takes the value. */
export function sessionTakes(item: SettingItem | undefined, value: unknown): boolean {
  if (item?.perSession !== true || item.presentation.retired !== undefined) return false
  return valueValidator(item)?.(value) === true
}

/** The outer layers, and inside them what one session set of its own. A value that it does not take is as if unset. */
export function evaluateForSession(
  input: Readonly<{
    definition: SettingDefinitions
    sources: readonly SettingSource[]
    session: Readonly<Record<string, unknown>>
  }>,
): SettingsEvaluationResult {
  const { definition, sources, session } = input
  const values = definition.items.flatMap(item =>
    Object.hasOwn(session, item.id) && sessionTakes(item, session[item.id])
      ? [{ itemId: item.id, value: { kind: 'value', value: session[item.id] }, locked: false }]
      : [],
  )
  return evaluateSettings({ definition, sources: [...sources, { id: SESSION_LAYER, values }] })
}
