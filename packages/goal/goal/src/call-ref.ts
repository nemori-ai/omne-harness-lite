const QUALIFIED = /^s[1-9][0-9]*:/u

/** The name of a tool call on a line of work: the number of its session there, from 1, and the id it has in that session. */
export const callRef = (segment: number, id: string): string => `s${String(segment)}:${id}`

/** The number of the session and the id a name carries, or null for an id that stands alone. */
export function readCallRef(ref: string): Readonly<{ segment: number; id: string }> | null {
  const [head] = QUALIFIED.exec(ref) ?? []
  return head === undefined
    ? null
    : { segment: Number(head.slice(1, -1)), id: ref.slice(head.length) }
}

/** The calls a citation may mean, the likeliest first: the one it names in full, then its id as one of the session that cites it. */
export function callsMeant(
  given: string,
  own: number,
): readonly Readonly<{ segment: number; id: string }>[] {
  const named = readCallRef(given)
  return [...(named === null ? [] : [named]), { segment: own, id: given }]
}
