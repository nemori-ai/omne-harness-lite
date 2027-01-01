import { attributeOf, readXml } from './xml.ts'

type Node = { name: string; attributes: string; text: string; inside: Node[] }
/** What to leave out of a piece of XML before it is compared, and how to read an attribute. */
export type Canon = Readonly<{
  without?: ReadonlySet<string>
  attribute?(tag: string, name: string, value: string): string | undefined
  /** Whether the order of what stands in a tag says nothing. */
  isSorted?: boolean
}>

const ATTRIBUTE = /([\w.:-]+)\s*=\s*(?:"[^"]*"|'[^']*')/gu
const TRUTH: Readonly<Record<string, string>> = { true: '1', false: '0' }
/** One way of writing a number and a truth: programs differ in the last digits and the words. */
const asSaid = (value: string): string =>
  /^-?\d*\.\d+(?:[Ee][-+]?\d+)?$/u.test(value)
    ? String(Number(Number(value).toPrecision(12)))
    : (TRUTH[value] ?? value)
const local = (name: string) => name.slice(name.indexOf(':') + 1)

function attributesOf(tag: string, attributes: string, { attribute }: Canon): string {
  const said: string[] = []
  for (const [, name] of attributes.matchAll(ATTRIBUTE)) {
    if (name === 'xmlns' || name!.startsWith('xmlns:') || name === 'xml:space') continue
    const value = asSaid(attributeOf({ attributes }, name!)!)
    const kept = attribute === undefined ? value : attribute(tag, name!, value)
    if (kept !== undefined) said.push(`${local(name!)}=${JSON.stringify(kept)}`)
  }
  return said.sort().join(' ')
}

function written({ name, attributes, text, inside }: Node, canon: Canon): string {
  const parts = inside.map(node => written(node, canon)).filter(part => part !== '')
  const said = text.trim()
  if (canon.isSorted) parts.sort()
  return `<${name}${attributes === '' ? '' : ` ${attributes}`}>${said}${parts.join('')}</>`
}

/** The pieces of XML under each tag that `wanted` names, each in one way of writing it. */
export function canonicals(
  source: string,
  wanted: (name: string, within: readonly string[]) => boolean,
  canon: Canon = {},
): readonly Readonly<{ name: string; said: string }>[] {
  const found: { name: string; said: string }[] = []
  const open: Node[] = []
  const around: string[] = []
  let skipped = 0
  readXml(source, {
    open(tag) {
      const isOut = canon.without?.has(tag.name) === true || tag.name === 'Fallback'
      if (skipped > 0 || isOut) skipped += 1
      else if (open.length > 0 || wanted(tag.name, around))
        open.push({
          name: tag.name,
          attributes: attributesOf(tag.name, tag.attributes, canon),
          text: '',
          inside: [],
        })
      around.push(tag.name)
    },
    text(value) {
      if (skipped === 0 && open.length > 0) open.at(-1)!.text += value
    },
    close(name) {
      around.pop()
      if (skipped > 0) {
        skipped -= 1
        return
      }
      const node = open.pop()
      if (node === undefined) return
      const parent = open.at(-1)
      if (parent === undefined) found.push({ name, said: written(node, canon) })
      else parent.inside.push(node)
    },
  })
  return found
}
