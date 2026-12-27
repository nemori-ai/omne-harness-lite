import type { Chip } from './line-chips.ts'

type At = Readonly<{ workspace: string; instance: string }>

/** Tells which of the places a session works in are copies made for it apart. Whoever keeps copies gives it. */
export interface CopiesTold {
  /** Undefined when it is no copy, as far as that is known; null when how much of it is not in its source yet cannot be told. */
  unlanded(tenant: string, at: At): number | null | undefined
  subscribe(tenant: string, workspace: string, listener: () => void): () => void
}

const OF_COPY = ' 的副本'

/** The chips of places that are copies say so, with how many of their files are not in the source yet. */
export function asCopies(
  chips: readonly Chip[],
  unlanded: ReadonlyMap<string, number | null>,
): readonly Chip[] {
  return chips.map(chip => {
    const left = unlanded.get(chip.key)
    if (left === undefined) return chip
    const words = `${chip.words}${OF_COPY}`
    if (left === null || left === 0) return { ...chip, words }
    const said = `还有 ${String(left)} 个文件没合`
    return {
      ...chip,
      words,
      aside: chip.aside === undefined ? said : `${chip.aside}，${said}`,
      hint: `${chip.hint}。${said}，收口时照样合；换掉或拿掉它也一样`,
    }
  })
}
