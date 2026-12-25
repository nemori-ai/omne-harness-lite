import type { Asked } from '../../src/lab/model-gateway/asked.ts'

const VALUE = 'value'
/** What a contributed block tells is under `value`; the blocks of the release are told as they are. */
const told = (read: Record<string, unknown>): Record<string, unknown> =>
  Object.keys(read).join() === VALUE ? (read[VALUE] as Record<string, unknown>) : read

/** Whether any reminder of a model request tells of the block. */
export const hasBlock = (asked: Asked | undefined, key: string): boolean =>
  (asked?.by('reminder') ?? []).some(each => each.text.includes(`<block key="${key}"`))

/** The value of one runtime context block of a model request, from the reminder the request carries last: one line of JSON. */
export function blockIn(asked: Asked | undefined, key: string): Record<string, unknown> {
  const pattern = new RegExp(`<block key="${key.replace('.', '\\.')}"[^>]*>\\n(.*)\\n`, 'gu')
  const reminders = (asked?.by('reminder') ?? []).map(each => each.text).join('\n')
  const block = [...reminders.matchAll(pattern)].at(-1)?.[1]
  if (block === undefined) throw new Error(`the request carries no ${key} block`)
  return told(JSON.parse(block) as Record<string, unknown>)
}
