import type { Asked } from '../../src/lab/model-gateway/asked.ts'

/** The value of one runtime context block of a model request, from the reminder the request carries last: one line of JSON. */
export function blockIn(asked: Asked | undefined, key: string): Record<string, unknown> {
  const pattern = new RegExp(`<block key="${key.replace('.', '\\.')}"[^>]*>\\n(.*)\\n`, 'gu')
  const reminders = (asked?.by('reminder') ?? []).map(each => each.text).join('\n')
  const block = [...reminders.matchAll(pattern)].at(-1)?.[1]
  if (block === undefined) throw new Error(`the request carries no ${key} block`)
  return JSON.parse(block) as Record<string, unknown>
}
