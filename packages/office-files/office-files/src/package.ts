import { attributeOf, readXml, xmlText, type Tag } from './xml.ts'
import { readZip, unpacked, type PackageLimits, type Unreadable, type ZipEntry } from './zip.ts'

export type OfficeKind = 'word' | 'excel' | 'powerpoint'

/** What one part of a package points at: a part by its path, or something outside the package by its address. */
export type Relation = Readonly<{ id: string; type: string; target: string; isOutside: boolean }>

export type OfficePackage = Readonly<{
  kind: OfficeKind
  /** The path of the part the others hang on. */
  main: string
  hasMacros: boolean
  isSigned: boolean
  entries: ReadonlyMap<string, ZipEntry>
  /** The text of a part. A part that is missing has none; one that cannot be unpacked throws `BadPart`. */
  text(path: string): string | undefined
  relationsOf(path: string): readonly Relation[]
  relationsPathOf(path: string): string
  nameOf(path: string): string | undefined
}>

export class BadPart extends Error {}

const KINDS: readonly (readonly [RegExp, OfficeKind])[] = [
  [/wordprocessingml|ms-word/iu, 'word'],
  [/spreadsheetml|ms-excel/iu, 'excel'],
  [/presentationml|ms-powerpoint/iu, 'powerpoint'],
]

const lastStep = (type: string) => type.slice(type.lastIndexOf('/') + 1)

export function resolved(from: string, target: string): string {
  const steps = target.startsWith('/') ? [] : from.split('/').slice(0, -1)
  for (const step of target.split('/')) {
    if (step === '..') steps.pop()
    else if (step !== '.' && step !== '') steps.push(step)
  }
  return steps.join('/')
}

/** Names in a package are compared without regard to case. */
const isSamePart = (one: string, other: string) => one.toLowerCase() === other.toLowerCase()

const relationsPath = (path: string) => {
  const at = path.lastIndexOf('/') + 1
  return `${path.slice(0, at)}_rels/${path.slice(at)}.rels`
}

/** What a package says one of its parts is: by its path, or else by the end of its name. */
function typeOf(types: string, path: string): string {
  const said: { own?: string; common?: string } = {}
  readXml(types, {
    open(tag) {
      const type = attributeOf(tag, 'ContentType') ?? ''
      if (tag.name === 'Override') {
        if (isSamePart(resolved('', attributeOf(tag, 'PartName') ?? ''), path)) said.own = type
      } else if (tag.name === 'Default') {
        if (path.endsWith(`.${attributeOf(tag, 'Extension') ?? '\0'}`)) said.common = type
      }
    },
  })
  return said.own ?? said.common ?? ''
}

/** Opens a package: which of the three it is, its parts and how they hang together. */
export function openPackage(bytes: Uint8Array, limits: PackageLimits): OfficePackage | Unreadable {
  const entries = readZip(bytes, limits)
  if (typeof entries === 'string') return entries
  const byName = new Map([...entries.keys()].map(name => [name.toLowerCase(), name]))
  const nameOf = (path: string) => (entries.has(path) ? path : byName.get(path.toLowerCase()))
  const text = (path: string): string | undefined => {
    const entry = entries.get(nameOf(path) ?? '')
    if (entry === undefined) return undefined
    const part = unpacked(entry)
    if (part === undefined) throw new BadPart(path)
    return xmlText(part)
  }
  const known = new Map<string, readonly Relation[]>()
  const relationsOf = (path: string): readonly Relation[] => {
    const held = known.get(path)
    if (held !== undefined) return held
    const found: Relation[] = []
    readXml(text(relationsPath(path)) ?? '<none/>', {
      open(tag: Tag) {
        if (tag.name !== 'Relationship') return
        const target = attributeOf(tag, 'Target') ?? ''
        const isOutside = attributeOf(tag, 'TargetMode') === 'External'
        found.push({
          id: attributeOf(tag, 'Id') ?? '',
          type: lastStep(attributeOf(tag, 'Type') ?? ''),
          target: isOutside ? target : resolved(path, target),
          isOutside,
        })
      },
    })
    known.set(path, found)
    return found
  }
  const main = relationsOf('').find(relation => relation.type === 'officeDocument')?.target
  if (main === undefined) return 'damaged'
  const types = text('[Content_Types].xml')
  if (types === undefined) return 'damaged'
  const mainType = typeOf(types, main)
  const kind = KINDS.find(([says]) => says.test(mainType))?.[1]
  if (kind === undefined || !byName.has(main.toLowerCase())) return 'damaged'
  const hasMacros =
    relationsOf(main).some(({ type }) => type === 'vbaProject') || /macroEnabled/iu.test(mainType)
  const isSigned = relationsOf('').some(({ type }) => type === 'origin')
  return {
    kind,
    main,
    hasMacros,
    isSigned,
    entries,
    text,
    relationsOf,
    relationsPathOf: relationsPath,
    nameOf,
  }
}
