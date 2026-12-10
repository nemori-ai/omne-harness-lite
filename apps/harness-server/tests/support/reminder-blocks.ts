/** The value of one runtime context block of a model request, from the reminder the request carries last. */
export function blockIn(body: string | undefined, key: string): Record<string, unknown> {
  const text = JSON.stringify(JSON.parse(body ?? '{}'))
  const name = key.replace('.', '\\.')
  const pattern = new RegExp(`<block key=\\\\"${name}\\\\"[^>]*>\\\\n(.*?)\\\\n<\\/block>`, 'gu')
  const block = [...text.matchAll(pattern)].at(-1)?.[1]
  if (block === undefined) throw new Error(`the request carries no ${key} block`)
  return JSON.parse(JSON.parse(`"${block}"`) as string) as Record<string, unknown>
}
