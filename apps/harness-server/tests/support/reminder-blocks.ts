import type { Asked } from '../../src/lab/model-gateway/asked.ts'

/** Whether any reminder of a model request tells of the block. */
export const hasBlock = (asked: Asked | undefined, key: string): boolean =>
  (asked?.by('reminder') ?? []).some(each => each.text.includes(`<block key="${key}"`))

/** The value of one runtime context block of a model request, from the reminder the request carries last: one line of JSON. */
export function blockIn(asked: Asked | undefined, key: string): Record<string, unknown> {
  const pattern = new RegExp(`<block key="${key.replace('.', '\\.')}"[^>]*>\\n(.*)\\n`, 'gu')
  const reminders = (asked?.by('reminder') ?? []).map(each => each.text).join('\n')
  const block = [...reminders.matchAll(pattern)].at(-1)?.[1]
  if (block === undefined) throw new Error(`the request carries no ${key} block`)
  return JSON.parse(block) as Record<string, unknown>
}

/** What a block tells, whoever puts it: the value of a contributed one is under `value`. */
export function saidIn(asked: Asked | undefined, key: string): Record<string, unknown> {
  const read = blockIn(asked, key)
  return Object.keys(read).join() === 'value' ? (read['value'] as Record<string, unknown>) : read
}
