/** A tool call as the history shows it once it was answered: `result` is what the agent was given to read. */
export type MadeCall = Readonly<{ tool: string; arguments: unknown; result: string }>
type Tagged = Readonly<{
  kind?: unknown
  value?: unknown
  lexeme?: unknown
  entries?: unknown
  items?: unknown
}>
export type Block = Readonly<{
  kind?: unknown
  callId?: unknown
  name?: unknown
  arguments?: unknown
  raw?: unknown
  text?: unknown
  visibility?: Readonly<{ toModel?: unknown }>
}>
export type Entry = Readonly<{
  payload?: Readonly<{ message?: Readonly<{ role?: unknown; blocks?: readonly Block[] }> }>
}>

/** The plain data of a JSON value kept in its tagged form; a value of another shape is kept as it is. */
export function plainOf(value: unknown): unknown {
  const tagged = value as Tagged | null
  if (typeof tagged !== 'object' || tagged === null) return value
  if (tagged.kind === 'object' && Array.isArray(tagged.entries))
    return Object.fromEntries(
      (tagged.entries as readonly Readonly<{ key: string; value: unknown }>[]).map(entry => [
        entry.key,
        plainOf(entry.value),
      ]),
    )
  if (tagged.kind === 'array' && Array.isArray(tagged.items)) return tagged.items.map(plainOf)
  if (tagged.kind === 'number') return Number(tagged.lexeme)
  if (tagged.kind === 'null') return null
  return 'value' in tagged ? tagged.value : value
}

type Asked = Readonly<{ ref: string; tool: string; arguments: unknown }>

export const blocksOf = (entry: unknown): readonly Block[] =>
  (entry as Entry | null)?.payload?.message?.blocks ?? []

export function askedIn(blocks: readonly Block[]): readonly Asked[] {
  return blocks.flatMap(({ kind, callId: ref, name: tool, arguments: given, raw }) =>
    (kind === 'tool_call' || kind === 'tool_call_unparsed') &&
    typeof ref === 'string' &&
    typeof tool === 'string'
      ? [{ ref, tool, arguments: kind === 'tool_call' ? plainOf(given) : raw }]
      : [],
  )
}

/** The texts of these blocks the model was given. What a result holds for a person alone is a copy made for an app to draw, and tells nothing of its own. */
export const modelTexts = (blocks: readonly Block[]): readonly string[] =>
  blocks.flatMap(({ text, visibility }) =>
    typeof text === 'string' && visibility?.toModel !== false ? [text] : [],
  )

function answeredIn(blocks: readonly Block[]): Readonly<{ ref: string; result: string }> | null {
  const [head, ...rest] = blocks
  if (head?.kind !== 'tool_result' || typeof head.callId !== 'string') return null
  return { ref: head.callId, result: modelTexts(rest).join('\n') }
}

export type Made = MadeCall & Readonly<{ ref: string }>

/** Beside each entry, the call it answers; null where it answers none. */
export function answersIn(entries: readonly unknown[]): readonly (Made | null)[] {
  const asked = new Map<string, Asked>()
  return entries.map(entry => {
    const blocks = blocksOf(entry)
    for (const call of askedIn(blocks)) asked.set(call.ref, call)
    const answer = answeredIn(blocks)
    const call = answer === null ? undefined : asked.get(answer.ref)
    return answer === null || call === undefined ? null : { ...call, result: answer.result }
  })
}

export const madeCalls = (entries: readonly unknown[]): readonly Made[] =>
  answersIn(entries).filter(made => made !== null)
