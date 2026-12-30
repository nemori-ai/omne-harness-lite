import {
  list,
  type Contract,
  type Entry,
  type Registry,
  type Scope,
  type Unavailable,
} from '@omne-harness/dynamis'
import type { ReactNode } from 'react'

export const PARTS_POINT = 'shell.parts'
export const PART_ATTRIBUTE = 'data-omne-part'
export const DRAWN_BY_ATTRIBUTE = 'data-omne-drawn-by'
/** Worn by what is drawn for the person alone, such as a live picture of something they work in: a picture of the page
 *  taken for an agent has that place painted over, and what it says is left out of what is read for one. */
export const FOR_PERSON = Object.freeze({ 'data-omne-for-person': '' })

export type PartProps = Readonly<{
  [PART_ATTRIBUTE]: string
  [DRAWN_BY_ATTRIBUTE]?: string
}>

const DEPTHS = ['tokens', 'style', 'render'] as const

export type PartDepth = (typeof DEPTHS)[number]

const CLOSED_WHY = ['no-tenant', 'speaks-as-system', 'locked'] as const

export type PartClosed = Readonly<{ why: (typeof CLOSED_WHY)[number]; note: string }>

export type PartDeclaration = Readonly<{
  name: string
  label: string
  summary: string
  within?: string | null
  depths: readonly PartDepth[]
  when?: string | null
  closed?: PartClosed
  framed?: true
}>

export type PartDeclarer = Readonly<{ declarePart: (declaration: PartDeclaration) => void }>

export type PartStanding = Readonly<Record<`data-${string}`, boolean | string>>

/** A drawing put on a part: the name and state are for its root, so the drawing it stands in for is given no name. */
export type PartRender<P = never> = (
  given: Readonly<{
    props: P
    part: Partial<PartProps> & PartStanding
    builtIn: () => ReactNode
  }>,
) => ReactNode

export type BuiltInDrawing = (name?: PartProps) => ReactNode

export type PartRoot = Readonly<{ name?: PartProps; standing?: PartStanding | undefined }>

export const namedRoot = (part: string): PartRoot => ({ name: { [PART_ATTRIBUTE]: part } })

export const givenToRender = (
  builtIn: BuiltInDrawing,
  props: unknown,
  { name, standing }: PartRoot,
  plugin: string | undefined,
): Parameters<PartRender>[0] => ({
  props: props as never,
  part: {
    ...name,
    ...standing,
    ...(plugin !== undefined && { [DRAWN_BY_ATTRIBUTE]: plugin }),
  },
  builtIn: () => builtIn(),
})

export type PartDrawer = Readonly<{
  drawn: (part: string, builtIn: BuiltInDrawing, props: unknown, root?: PartRoot) => ReactNode
}>

export type Part<P = undefined> = Readonly<{
  name: string
  declaration: PartDeclaration
  props: PartProps
  declare: (shell: PartDeclarer) => void
  draw: (shell: PartDrawer, builtIn: BuiltInDrawing, props: P, standing?: PartStanding) => ReactNode
}>

type PartItem = Readonly<{
  label: string
  summary: string
  within: string | null
  depths: readonly PartDepth[]
  when: string | null
  closed: PartClosed | null
}>

export type DeclaredPart = PartItem & Readonly<{ name: string; by: readonly string[] }>

export type PartsRead =
  | Readonly<{
      kind: 'read'
      parts: readonly DeclaredPart[]
      conflicts: readonly Readonly<{ name: string; by: readonly string[] }>[]
    }>
  | Unavailable

export const partsContract: Contract = {
  name: PARTS_POINT,
  title: '部位',
  tree: 'client',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name of the part: <host>.<area>, or with a part and one more under it',
  gives: 'nothing: a part is declared here, it is drawn by the module that declares it',
  item: {
    kind: 'data',
    fields: { label: 'string', summary: 'string', depths: 'array' },
    shape: {
      kind: 'object',
      says: 'one part of the app a tenant may change',
      fields: {
        label: { shape: { kind: 'text' }, says: 'what a person sees this part called' },
        summary: { shape: { kind: 'text' }, says: 'one line on what sits here' },
        depths: {
          shape: {
            kind: 'array',
            item: { kind: 'literal', values: ['tokens', 'style', 'render'] },
          },
          says: 'how deep it may be changed: its tokens, its style, or the whole drawing',
        },
      },
    },
  },
  trial:
    'It is declared by the module that draws it; OmneExtensionPoints show shell.parts lists what each takes.',
  resolve: 'conflict',
  binding: 'run',
  onError: 'a name declared two ways stands for no part, and nothing can be changed by it',
  version: 1,
  revision: 3,
  keys: 'private',
  conformance: null,
  summary:
    'The parts of the interface that have a name: what each is called, what it is, what it is inside, which depths of change it opens, and why the others are closed. A part a plugin declares is named after the plugin.',
  example:
    '{"point":"shell.parts","key":"<plugin>.title","data":{"label":"Title","summary":"The title of the page this plugin adds","depths":["style"]}}',
}

const SEGMENT = /^[a-z][a-z0-9-]*$/u

function nameFault(name: string): string | null {
  const segments = name.split('.')
  const count = segments.length
  if (count < 2 || count > 4)
    return `the name has ${count} segment${count === 1 ? '' : 's'}, a part has two to four`
  const bad = segments.find(segment => !SEGMENT.test(segment))
  return bad === undefined
    ? null
    : `the segment ${bad} is not lower case letters, digits and hyphens after a letter`
}

function depthsFault(depths: readonly string[]): string | null {
  const unknown = depths.find(depth => !(DEPTHS as readonly string[]).includes(depth))
  if (unknown !== undefined) return `the depth ${unknown} is not one of ${DEPTHS.join(', ')}`
  const twice = depths.find((depth, index) => depths.indexOf(depth) !== index)
  return twice === undefined ? null : `the depth ${twice} is named twice`
}

function closedFault({ closed, depths }: PartDeclaration): string | null {
  if (closed === undefined) return null
  if (!(CLOSED_WHY as readonly string[]).includes(closed.why))
    return `the reason ${closed.why} is not one of ${CLOSED_WHY.join(', ')}`
  if (closed.note.trim() === '') return 'the note of why the part is closed is empty'
  return DEPTHS.every(depth => depths.includes(depth))
    ? 'the part opens every depth, so nothing is closed'
    : null
}

/** Why a module whose parts go under `host` may not declare this part, or null when it may. */
export function partFault(declaration: PartDeclaration, host: string): string | null {
  const { name, within } = declaration
  const shape = nameFault(name)
  if (shape !== null) return shape
  const under = name.slice(0, name.indexOf('.'))
  if (under !== host) return `the name is under ${under}, this module declares under ${host}`
  if (within === name) return 'the part is inside itself'
  const outer = within === undefined || within === null ? null : nameFault(within)
  if (outer !== null) return `within: ${outer}`
  const depths = depthsFault(declaration.depths)
  if (depths !== null) return depths
  const closed = closedFault(declaration)
  if (closed !== null) return closed
  if (declaration.label.trim() === '') return 'the label is empty'
  if (typeof declaration.when === 'string' && declaration.when.trim() === '')
    return 'the note of when it is drawn is empty'
  return declaration.summary.trim() === '' ? 'the summary is empty' : null
}

/** The host a view module declares under: its name without the `-ui` it ends with. */
export function partHostOf(module: string): string {
  return module.replace(/~\d+$/u, '').replace(/-ui$/u, '')
}

export function partEntry(declaration: PartDeclaration): Entry<PartItem> {
  const item: PartItem = {
    label: declaration.label,
    summary: declaration.summary,
    within: declaration.within ?? null,
    depths: [...declaration.depths],
    when: declaration.when ?? null,
    closed: declaration.closed ?? null,
  }
  return {
    point: PARTS_POINT,
    key: declaration.name,
    id: '',
    scope: [],
    rank: 0,
    digest: JSON.stringify([
      item.label,
      item.summary,
      item.within,
      item.depths,
      item.when,
      item.closed,
    ]),
    item,
  }
}

export function definePart<P = undefined>(declaration: PartDeclaration): Part<P> {
  const { name, framed } = declaration
  const props: PartProps = { [PART_ATTRIBUTE]: name }
  const root = framed === true ? {} : namedRoot(name)
  return {
    name,
    declaration,
    props,
    declare: shell => shell.declarePart(declaration),
    draw: (shell, builtIn, given, standing) =>
      shell.drawn(name, builtIn, given, { ...root, standing }),
  }
}

/** The parts declared now, in the order of the registry; a name declared two ways stands for no part. */
export function partsOn(registry: Registry, asker: Scope = []): PartsRead {
  const read = list<PartItem>(registry, PARTS_POINT, null, asker)
  if (read.kind !== 'read') return read
  const parts = read.items.map(({ entry, holders }) => ({
    name: entry.key,
    ...entry.item,
    within: entry.item.within ?? null,
    when: entry.item.when ?? null,
    closed: entry.item.closed ?? null,
    by: holders.map(holder => holder.fiber),
  }))
  const conflicts = read.conflicts.map(entries => ({
    name: entries[0]?.key ?? '',
    by: entries.map(entry => entry.instance.fiber).sort(),
  }))
  return { kind: 'read', parts, conflicts }
}
