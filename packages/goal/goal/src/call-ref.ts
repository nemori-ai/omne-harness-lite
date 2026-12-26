const QUALIFIED = /^s[1-9][0-9]*:/u

/** The name of a tool call of some work: the segment of the work it was made in, from 1, and the id it has there. A provider may use an id again in another segment. */
export const callRef = (segment: number, id: string): string => `s${String(segment)}:${id}`

/** The segment and the id a name carries, or null for an id that stands alone. */
export function readCallRef(ref: string): Readonly<{ segment: number; id: string }> | null {
  const [head] = QUALIFIED.exec(ref) ?? []
  return head === undefined
    ? null
    : { segment: Number(head.slice(1, -1)), id: ref.slice(head.length) }
}

/** The calls a citation may mean, the likeliest first: the one it names in full, then its id as one of the segment that cites it. */
export function callsMeant(
  given: string,
  own: number,
): readonly Readonly<{ segment: number; id: string }>[] {
  const named = readCallRef(given)
  return [...(named === null ? [] : [named]), { segment: own, id: given }]
}
