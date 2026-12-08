type Said = Readonly<{ units: readonly string[]; whole: boolean }>

export type FallEvidence = Readonly<{
  /** The unit the fall of the process was traced to by the process itself. */
  traced: string | undefined
  slotUnits: readonly string[]
}>

function saidOf(pong: unknown): Said | undefined {
  if (typeof pong !== 'object' || pong === null) return undefined
  if (Reflect.get(pong, 'more') === true) return { units: [], whole: false }
  const working: unknown = Reflect.get(pong, 'working')
  if (!Array.isArray(working)) return undefined
  const units = working.filter((unit): unit is string => typeof unit === 'string')
  return { units, whole: true }
}

/** Which units a worker was at work on when it fell: what it said at its last beat, what the door gave it since two beats,
 *  and what was blamed at its last fall and came back since. A worker that just started cannot tell what an earlier one left under way. */
export class Suspects {
  readonly #said = new Map<number, Said>()
  readonly #given = new Map<number, readonly [Set<string>, Set<string>]>()
  readonly #watched = new Map<number, ReadonlySet<string>>()
  readonly #back = new Map<number, Set<string>>()

  #seen(slot: number, unit: string): void {
    if (this.#watched.get(slot)?.has(unit) !== true) return
    const back = this.#back.get(slot) ?? new Set<string>()
    back.add(unit)
    this.#back.set(slot, back)
  }

  given(slot: number, unit: string | undefined): void {
    if (unit === undefined) return
    const kept = this.#given.get(slot) ?? [new Set<string>(), new Set<string>()]
    kept[0].add(unit)
    this.#given.set(slot, kept)
    this.#seen(slot, unit)
  }

  beat(slot: number, pong: unknown): void {
    const latest = this.#given.get(slot)?.[0] ?? new Set<string>()
    this.#given.set(slot, [new Set(), latest])
    const said = saidOf(pong)
    if (said === undefined) return
    this.#said.set(slot, said)
    for (const unit of said.units) this.#seen(slot, unit)
  }

  fell(slot: number, evidence: FallEvidence): readonly string[] {
    const said = this.#said.get(slot)
    const given = (this.#given.get(slot) ?? []).flatMap(each => [...each])
    const back = this.#back.get(slot) ?? []
    for (const kept of [this.#said, this.#given, this.#back]) kept.delete(slot)
    const told = said?.whole === false ? evidence.slotUnits : (said?.units ?? [])
    const blamed =
      evidence.traced === undefined ? [...new Set([...told, ...given, ...back])] : [evidence.traced]
    this.#watched.set(slot, new Set(blamed))
    return blamed
  }
}
