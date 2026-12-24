import { createHash } from 'node:crypto'

/** Beside a name while it is changed: `held` is a second name of what was there, `staged` what is to be there. */
export type SideNames = Readonly<{ name: string; tag: string; held: string; staged: string }>

const NAME_MOST_BYTES = 255
const LONGEST_CHARACTER = 4
const SIDE = /^\.omne-(?:held|new)-([0-9a-f]{16})-(.+)$/su

const tagOf = (name: string) => createHash('sha256').update(name).digest('hex').slice(0, 16)
const heldName = (tag: string, rest: string) => `.omne-held-${tag}-${rest}`

const sides = (name: string, tag: string, rest: string): SideNames => ({
  name,
  tag,
  held: heldName(tag, rest),
  staged: `.omne-new-${tag}-${rest}`,
})

/** The start of a name, whole characters only, in at most so many bytes. */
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

export function sideNames(name: string): SideNames {
  const tag = tagOf(name)
  return sides(name, tag, fitting(name, NAME_MOST_BYTES - Buffer.byteLength(heldName(tag, ''))))
}

/** What a side name stands beside. A name too long to be written in it is looked for among its neighbours;
 *  gone from there too, the part of it that was written stands for it. */
export function sidesFrom(side: string, neighbours: readonly string[]): SideNames | undefined {
  const [, tag, rest] = SIDE.exec(side) ?? []
  if (tag === undefined || rest === undefined) return undefined
  if (tagOf(rest) === tag) return sides(rest, tag, rest)
  if (Buffer.byteLength(heldName(tag, rest)) <= NAME_MOST_BYTES - LONGEST_CHARACTER)
    return undefined
  return sides(neighbours.find(name => tagOf(name) === tag) ?? rest, tag, rest)
}
