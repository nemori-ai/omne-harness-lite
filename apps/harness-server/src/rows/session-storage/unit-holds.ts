export type SessionUnit = Readonly<{ tenant: string; session: string }>

const holds = new Map<string, number>()
const keyOf = (unit: SessionUnit): string => `${unit.tenant}/${unit.session}`

/** Work of this process that asks a session while no Run of it is open keeps the unit of the session here.
 *  The answer gives the hold back; a second call of it does nothing. */
export function holdSessionUnit(unit: SessionUnit): () => void {
  const key = keyOf(unit)
  holds.set(key, (holds.get(key) ?? 0) + 1)
  let held = true
  return () => {
    if (!held) return
    held = false
    const left = (holds.get(key) ?? 1) - 1
    if (left > 0) holds.set(key, left)
    else holds.delete(key)
  }
}

export function sessionUnitHeld(unit: SessionUnit): boolean {
  return holds.has(keyOf(unit))
}
