import type { SettingView } from '@omne-harness/assets-protocol'

type Permission = Extract<SettingView, { kind: 'permission' }>

/** A permission item a governance declaration interprets now: a value is in force, and a person can pick another. */
export const inForce = (view: SettingView): view is Permission =>
  view.kind === 'permission' && view.undeclared !== true

/** The gate an answer to `describe-setting` carries, once a declaration interprets it; before that, and once it is withdrawn, nothing. */
export function gateInForce(
  answer: Readonly<{ outcome: string; body?: unknown }>,
): Permission | undefined {
  if (answer.outcome !== 'succeeded') return undefined
  const { item } = answer.body as { item: SettingView }
  return inForce(item) ? item : undefined
}
