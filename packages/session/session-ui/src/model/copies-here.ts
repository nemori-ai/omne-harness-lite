import type { Chip } from './line-chips.ts'

type At = Readonly<{ workspace: string; instance: string }>

/** How many files of a copy are not in its source yet. `isOld`: as it was read last, for it cannot be read now. */
export type Unlanded =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'unreadable' }>
  | Readonly<{ kind: 'read'; count: number; isOld: boolean }>

/** Tells which of the places a session works in are copies made for it apart. Whoever keeps copies gives it. */
export interface CopiesTold {
  /** Undefined when it is no copy, as far as that is known. */
  unlanded(tenant: string, at: At): Unlanded | undefined
  subscribe(tenant: string, workspace: string, listener: () => void): () => void
}

const OF_COPY = ' 的副本'

const LEFT_UNREAD = '现在读不出还有几个文件没合'

function leftWords(left: Unlanded): string | null {
  if (left.kind === 'unread') return null
  if (left.kind === 'unreadable') return LEFT_UNREAD
  if (left.isOld)
    return left.count === 0 ? LEFT_UNREAD : `${LEFT_UNREAD}，上一次是 ${String(left.count)} 个`
  return left.count === 0 ? null : `还有 ${String(left.count)} 个文件没合`
}

/** The chips of places that are copies say so, with how many of their files are not in the source yet. */
export function asCopies(
  chips: readonly Chip[],
  unlanded: ReadonlyMap<string, Unlanded>,
): readonly Chip[] {
  return chips.map(chip => {
    const left = unlanded.get(chip.key)
    if (left === undefined) return chip
    const words = `${chip.words}${OF_COPY}`
    const said = leftWords(left)
    if (said === null) return { ...chip, words }
    return {
      ...chip,
      words,
      aside: chip.aside === undefined ? said : `${chip.aside}，${said}`,
      hint: `${chip.hint}。${said}，收口时照样合；换掉或拿掉它也一样`,
    }
  })
}
