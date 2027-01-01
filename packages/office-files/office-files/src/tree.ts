import { attributeOf, readXml } from './xml.ts'

export type Branch = Readonly<{
  name: string
  attributes: string
  start: number
  inside: readonly (Branch | string)[]
}>

/** A document as one tree, for what has to be looked at from more than one side. */
export function treeOf(source: string): Branch {
  type Open = Branch & { inside: (Branch | string)[] }
  const root: Open = { name: '', attributes: '', start: 0, inside: [] }
  const open = [root]
  readXml(source, {
    open({ name, attributes, start }) {
      const branch: Open = { name, attributes, start, inside: [] }
      open.at(-1)!.inside.push(branch)
      open.push(branch)
    },
    text: value => void open.at(-1)!.inside.push(value),
    close: () => void open.pop(),
  })
  return root
}

export const branches = ({ inside }: Branch): readonly Branch[] =>
  inside.filter(each => typeof each !== 'string')
export const child = (of: Branch, name: string): Branch | undefined =>
  branches(of).find(each => each.name === name)
export const wordsIn = (of: Branch): string =>
  of.inside.map(each => (typeof each === 'string' ? each : wordsIn(each))).join('')
export const valueOf = (of: Branch | undefined, name = 'w:val'): string | undefined =>
  of === undefined ? undefined : attributeOf(of, name)

/** Everything below, from the first on, and below what `isPast` names only if it is the one asked for. */
export function* below(
  of: Branch,
  isPast: (branch: Branch) => boolean = () => false,
): Iterable<Branch> {
  for (const each of branches(of)) {
    yield each
    if (!isPast(each)) yield* below(each, isPast)
  }
}

export type Kept = Readonly<{
  without?: ReadonlySet<string>
  attribute?(tag: string, name: string, value: string): string | undefined
}>
const ATTRIBUTE = /([\w.:-]+)\s*=\s*(?:"[^"]*"|'[^']*')/gu

/** One way of writing a branch. */
export function saidBy(of: Branch, kept: Kept = {}): string {
  if (kept.without?.has(of.name)) return ''
  const attributes: string[] = []
  for (const [, name] of of.attributes.matchAll(ATTRIBUTE)) {
    if (name!.startsWith('xmlns') || name === 'xml:space') continue
    const value = attributeOf(of, name!)!
    const said = kept.attribute === undefined ? value : kept.attribute(of.name, name!, value)
    if (said !== undefined)
      attributes.push(` ${name!.slice(name!.indexOf(':') + 1)}=${JSON.stringify(said)}`)
  }
  const inside = of.inside.map(each =>
    typeof each === 'string' ? each.trim() : saidBy(each, kept),
  )
  return `<${of.name}${attributes.sort().join('')}>${inside.join('')}</>`
}
