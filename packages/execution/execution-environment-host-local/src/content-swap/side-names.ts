import { createHash, randomBytes } from 'node:crypto'

/** Beside a name while it is changed: `held` is a second name of what was there, `staged` what is to be there.
 *  `copied` is that too, of a copy: it is in the file copied from, so nothing is lost with it. */
export type SideNames = Readonly<{
  name: string
  tag: string
  held: string
  staged: string
  copied: string
}>

const NAME_MOST_BYTES = 255
const LONGEST_CHARACTER = 4
const SIDE = /^\.omne-(?:held|new|copy)-([0-9a-f]{16})-(.+)$/su

type Fold = (name: string) => string
const asIs: Fold = name => name

const tagOf = (name: string, fold: Fold) =>
  createHash('sha256').update(fold(name)).digest('hex').slice(0, 16)
const heldName = (tag: string, rest: string) => `.omne-held-${tag}-${rest}`

const sides = (name: string, tag: string, rest: string): SideNames => ({
  name,
  tag,
  held: heldName(tag, rest),
  staged: `.omne-new-${tag}-${rest}`,
  copied: `.omne-copy-${tag}-${rest}`,
})

function fitting(name: string, most: number): string {
  let used = 0
  let end = 0
  for (const char of name) {
    used += Buffer.byteLength(char)
    if (used > most) break
    end += char.length
  }
  return name.slice(0, end)
}

/** `fold` gives one spelling to the names the volume takes for the same one, so their side names have one tag. */
export function sideNames(name: string, fold: Fold = asIs): SideNames {
  const tag = tagOf(name, fold)
  return sides(name, tag, fitting(name, NAME_MOST_BYTES - Buffer.byteLength(heldName(tag, ''))))
}

/** What a side name stands beside. A name too long to be written in it is looked for among its neighbours;
 *  gone from there too, the part of it that was written stands for it. */
export function sidesFrom(
  side: string,
  neighbours: readonly string[],
  fold: Fold = asIs,
): SideNames | undefined {
  const [, tag, rest] = SIDE.exec(side) ?? []
  if (tag === undefined || rest === undefined) return undefined
  if (tagOf(rest, fold) === tag) return sides(rest, tag, rest)
  if (Buffer.byteLength(heldName(tag, rest)) <= NAME_MOST_BYTES - LONGEST_CHARACTER)
    return undefined
  const named = neighbours.filter(name => tagOf(name, fold) === tag)
  return sides(named.find(name => name.startsWith(rest)) ?? named[0] ?? rest, tag, rest)
}

/** A name anyone sees, for what stood under a hidden one and can be put nowhere else. */
export function foundName(name: string): string {
  const end = `.omne-found-${randomBytes(4).toString('hex')}`
  return `${fitting(name, NAME_MOST_BYTES - Buffer.byteLength(end))}${end}`
}
