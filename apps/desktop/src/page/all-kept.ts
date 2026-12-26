type AllKept = () => Promise<boolean>
export type LeavingAnswer = Readonly<{ leaving?: (allKept: AllKept) => () => void }>

/** The window asks once before it goes: whoever keeps something a person wrote has a part in the answer. */
export function answeredAllKept(): (allKept: AllKept) => () => void {
  const asked = new Set<AllKept>()
  const omneAllKept: AllKept = async () =>
    (await Promise.all([...asked].map(ask => ask()))).every(Boolean)
  return allKept => {
    asked.add(allKept)
    Object.assign(globalThis, { omneAllKept })
    return () => {
      asked.delete(allKept)
      if (asked.size === 0) Reflect.deleteProperty(globalThis, 'omneAllKept')
    }
  }
}
