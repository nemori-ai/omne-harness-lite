// What omne does not hand on from a server of tools, put back into a request to the model in the shape the pictures of
// omne itself have there.
const MARK = /\[picture ([0-9a-f]{24}), given below\]/gu
export const markOf = id => `[picture ${id}, given below]`

/** `kept` reads what the bridge kept under a name. Only the way that is used here is known; another one is refused. */
export function withKept(body, tool, kept) {
  if (!Array.isArray(body.input))
    throw new Error('no such request was ever given its pictures back')
  const input = body.input.flatMap(item => {
    if (item.type !== 'function_call_output') return [item]
    const ids = [...JSON.stringify(item.output).matchAll(MARK)].map(([, id]) => id)
    if (ids.length === 0) return [item]
    const content = ids.map(id => ({ type: 'input_image', image_url: kept(id) }))
    return [item, { type: 'message', role: 'user', content }]
  })
  const { instructions, tools } = JSON.parse(kept('words.json'))
  const words = [instructions, ...tools.map(({ name, description }) => `${name}: ${description}`)]
  const told = body.tools?.map(one =>
    one.name === tool
      ? { ...one, description: [one.description, 'In its own words:', ...words].join('\n\n') }
      : one,
  )
  return { ...body, input, ...(told && { tools: told }) }
}
