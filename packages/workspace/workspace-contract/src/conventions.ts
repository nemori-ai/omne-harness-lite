import { relativePath, ROOT_PATH, type RelativePath } from './files.ts'
import {
  NotSettings,
  readBoth,
  sectionIn,
  type SettingsTexts,
  type UnreadableSettings,
} from './workspace-settings.ts'

declare const conventionNameValue: unique symbol
export type ConventionName = string & { readonly [conventionNameValue]: true }

export const CONVENTION_NAME = '^[a-z][a-z0-9-]*$'
const NAME = new RegExp(CONVENTION_NAME, 'u')

export const conventionName = (text: unknown): ConventionName | null =>
  typeof text === 'string' && NAME.test(text) ? (text as ConventionName) : null

/** What a directory follows that nothing was said of. */
export const CODE_CONVENTION = 'code' as ConventionName

export type DeclaredConvention = Readonly<{ path: RelativePath; convention: ConventionName }>
export type Declarations =
  | Readonly<{ kind: 'read'; declared: readonly DeclaredConvention[] }>
  | UnreadableSettings

/** In one file. Null: what is said elsewhere of the path is taken back. */
export type WrittenConventions = ReadonlyMap<RelativePath, ConventionName | null>

export function conventionsIn(text: string): WrittenConventions {
  return new Map(
    Object.entries(sectionIn(text, 'conventions')).map(([key, value]) => {
      const path = relativePath(key)
      if (path === null)
        throw new NotSettings(`conventions names ${JSON.stringify(key)}, which is no path in here`)
      const convention = conventionName(value)
      if (convention === null && value !== null)
        throw new NotSettings(
          `conventions says ${JSON.stringify(value)} of ${path}, which is no name of a convention`,
        )
      return [path, convention] as const
    }),
  )
}

const byPath = (left: DeclaredConvention, right: DeclaredConvention): number =>
  left.path < right.path ? -1 : 1

/** What is written locally goes before what is shared, path by path. */
export function readDeclarations(files: SettingsTexts): Declarations {
  const read = readBoth(files, conventionsIn)
  if (read.kind === 'unreadable') return read
  const said = new Map([...(read.shared ?? []), ...(read.local ?? [])])
  const declared = [...said].flatMap(([path, convention]) =>
    convention === null ? [] : [{ path, convention }],
  )
  return { kind: 'read', declared: declared.sort(byPath) }
}

const holds = (directory: RelativePath, path: RelativePath): boolean =>
  directory === ROOT_PATH || directory === path || path.startsWith(`${directory}/`)

/** The declaration of the nearest directory over a path, itself included; null when none has one. */
export function declarationOver(
  declared: readonly DeclaredConvention[],
  path: RelativePath,
): DeclaredConvention | null {
  const depth = (each: DeclaredConvention) => (each.path === ROOT_PATH ? 0 : each.path.length)
  return declared
    .filter(each => holds(each.path, path))
    .reduce<DeclaredConvention | null>(
      (nearest, each) => (nearest === null || depth(each) > depth(nearest) ? each : nearest),
      null,
    )
}

/** What a convention brings for an agent to do: `fills` names the parameters the instance and the directory go into. */
export type ConventionOperation = Readonly<{
  name: string
  says: string
  tool: string
  command: string
  effect: 'internal' | 'external'
  requires: readonly string[]
  paths: readonly string[]
  fills: Readonly<{ instance: string; directory: string }>
}>

/** What a convention is called, how a directory that follows it looks, and what an agent is told of it. */
export type Interpretation = Readonly<{
  title: string
  says: string
  /** A directory that has something of one of these names directly in it looks like this convention. */
  signs?: readonly string[]
  skill?: string
  operations?: readonly ConventionOperation[]
  offer?: string
}>

export const offerOf = ({ title, offer }: Interpretation): string => offer ?? `按 ${title} 看`

/** What stands for one name now, for the tenant who asks. `by`: who put the ones that differ. */
export type Present =
  | Readonly<{ kind: 'one'; interpretation: Interpretation }>
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'conflict'; by: readonly string[] }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

/** What is said of a directory. `isThere`: there is such a directory now. */
export type Said =
  | Readonly<{ kind: 'nothing' }>
  | Readonly<{ kind: 'declared'; convention: ConventionName; isThere: boolean }>
  | UnreadableSettings

/** Where it is anything but `in-effect`, the directory opens as code does. */
export type ConventionStanding =
  | Readonly<{ kind: 'code' }>
  | Readonly<{
      kind: 'in-effect'
      convention: ConventionName
      isThere: boolean
      interpretation: Interpretation
    }>
  | Readonly<{ kind: 'not-installed'; convention: ConventionName; isThere: boolean }>
  | Readonly<{ kind: 'conflict'; convention: ConventionName; by: readonly string[] }>
  | Readonly<{ kind: 'uninterpreted'; convention: ConventionName; reason: string }>
  | Readonly<{ kind: 'undeclared'; file: RelativePath; reason: string }>

export function conventionStanding(
  said: Said,
  presentFor: (convention: ConventionName) => Present,
): ConventionStanding {
  if (said.kind === 'nothing') return { kind: 'code' }
  if (said.kind === 'unreadable')
    return { kind: 'undeclared', file: said.file, reason: said.reason }
  const { convention, isThere } = said
  const present = presentFor(convention)
  switch (present.kind) {
    case 'one':
      return {
        kind: 'in-effect',
        convention,
        isThere,
        interpretation: present.interpretation,
      }
    case 'none':
      return { kind: 'not-installed', convention, isThere }
    case 'conflict':
      return { kind: 'conflict', convention, by: present.by }
    case 'unreadable':
      return { kind: 'uninterpreted', convention, reason: present.reason }
  }
}
