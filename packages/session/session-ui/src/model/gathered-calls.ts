import type { Item, Part } from './conversation.ts'

type ToolCallPart = Extract<Part, { kind: 'tool-call' }>
/** Whether whoever draws a call draws it together with others of the same reply. */
export type Gathers = (call: ToolCallPart) => boolean

const isGathered = (part: Part, gathers: Gathers): part is ToolCallPart =>
  part.kind === 'tool-call' && gathers(part)

/** What each gathered call came to in the background, by its reference: it is told with the call and nowhere else. */
function outcomesOf(items: readonly Item[], gathers: Gathers): ReadonlyMap<string, ToolCallPart> {
  const found = new Map<string, ToolCallPart>()
  for (const item of items)
    if (item.kind === 'message' && item.role === 'tool')
      for (const part of item.parts)
        if (isGathered(part, gathers) && part.reference !== undefined)
          found.set(part.reference, part)
  return found
}

/** The calls of one reply that are drawn together stand as one part where the first of them stood. */
export function gatherCalls(items: readonly Item[], gathers: Gathers): readonly Item[] {
  const outcomes = outcomesOf(items, gathers)
  return items.flatMap((item): readonly Item[] => {
    if (item.kind !== 'message') return [item]
    const calls = item.parts.filter(part => isGathered(part, gathers))
    const [first] = calls
    if (first === undefined) return [item]
    if (item.role === 'tool') {
      const parts = item.parts.filter(part => !isGathered(part, gathers))
      return parts.length === 0 ? [] : [{ ...item, parts }]
    }
    const settled = calls.map(call => {
      const end = call.reference === undefined ? undefined : outcomes.get(call.reference)
      return end === undefined ? call : { ...call, result: end.result, ended: true }
    })
    const parts = item.parts.flatMap((part): readonly Part[] =>
      part === first
        ? [{ kind: 'gathered', key: first.key, calls: settled }]
        : isGathered(part, gathers)
          ? []
          : [part],
    )
    return [{ ...item, parts }]
  })
}

export const referencesIn = (items: readonly Item[]): readonly string[] =>
  items.flatMap(item =>
    item.kind === 'message'
      ? item.parts.flatMap(part =>
          part.kind === 'gathered' ? part.calls.flatMap(({ reference }) => reference ?? []) : [],
        )
      : [],
  )

const NONE: ReadonlySet<string> = new Set()

/** The calls the open conversation draws together, so that they are not counted once more beside it. */
export class GatheredCalls {
  readonly #listeners = new Set<() => void>()
  #of: Readonly<{ session: string; calls: ReadonlySet<string> }> | null = null

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener)
    return () => void this.#listeners.delete(listener)
  }

  of(session: string): ReadonlySet<string> {
    return this.#of?.session === session ? this.#of.calls : NONE
  }

  show(session: string, references: readonly string[]): void {
    const known = this.of(session)
    if (known.size === references.length && references.every(each => known.has(each))) return
    this.#of = { session, calls: new Set(references) }
    for (const listener of this.#listeners) listener()
  }
}
