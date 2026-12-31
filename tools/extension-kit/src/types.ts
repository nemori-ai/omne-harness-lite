import { CATALOG, type Contract } from '@omne-harness/dynamis'
import { shapeProblem, type Field, type Shape } from '@omne-harness/shape'
import type { Snapshot } from './snapshot.ts'

const NAME = /^[A-Za-z_$][\w$]*$/u
const keyOf = (name: string): string => (NAME.test(name) ? name : JSON.stringify(name))
const words = (text: string): string => text.replaceAll('*/', '* /').replaceAll(/\s+/gu, ' ')
const noted = (says: string | undefined, pad: string): string =>
  says === undefined ? '' : `${pad}/** ${words(says)} */\n`

function fieldOf([name, field]: readonly [string, Field], pad: string): string {
  const says = field.says ?? ('says' in field.shape ? field.shape.says : undefined)
  const mark = field.optional === true ? '?' : ''
  return `${noted(says, pad)}${pad}${keyOf(name)}${mark}: ${typeOf(field.shape, pad)}`
}

const LEAVES = {
  text: 'string',
  number: 'number',
  integer: 'number',
  boolean: 'boolean',
  null: 'null',
  json: 'Json',
} as const

/** A shape as the type it is: what the shape says of a value is kept beside it as words. */
export function typeOf(shape: Shape, pad = ''): string {
  switch (shape.kind) {
    case 'pattern':
      return 'string'
    case 'literal':
      return shape.values.map(value => JSON.stringify(value)).join(' | ')
    case 'object': {
      const fields = Object.entries(shape.fields)
      if (fields.length === 0) return 'Record<string, never>'
      return `{\n${fields.map(field => fieldOf(field, `${pad}  `)).join('\n')}\n${pad}}`
    }
    case 'record':
      return `Record<string, ${typeOf(shape.value, pad)}>`
    case 'array': {
      const item = typeOf(shape.item, pad)
      return shape.nonempty === true ? `[${item}, ...Array<${item}>]` : `Array<${item}>`
    }
    case 'one-of':
      return shape.shapes.map(each => `(${typeOf(each, pad)})`).join(' | ')
    case 'function': {
      const takes = shape.takes.map(({ name, shape: each }) => `${name}: ${typeOf(each, pad)}`)
      return `(${takes.join(', ')}) => ${typeOf(shape.gives, pad)}`
    }
    case 'opaque':
      return `Opaque<${JSON.stringify(shape.name)}>`
    default:
      return LEAVES[shape.kind]
  }
}

function parsed(shape: unknown): Shape | undefined {
  if (typeof shape === 'string')
    try {
      return parsed(JSON.parse(shape))
    } catch {
      return undefined
    }
  return shape !== undefined && shapeProblem(shape) === null ? (shape as Shape) : undefined
}

type Told = Readonly<{
  name: string
  title: string
  kind: string
  shape: Shape | undefined
}>
type Category = Readonly<{ point: string; contract: Readonly<{ shape?: Shape }> }>

const lines = (points: readonly Told[]): string =>
  points
    .toSorted((a, b) => (a.name < b.name ? -1 : 1))
    .map(
      ({ name, title, shape }) =>
        `${noted(title, '  ')}  ${JSON.stringify(name)}: ${shape === undefined ? 'unknown' : typeOf(shape, '  ')}`,
    )
    .join('\n')

const interfaceOf = (name: string, says: string, points: readonly Told[]): string =>
  `/** ${says} */\nexport interface ${name} {\n${lines(points)}\n}\n`

/** At the point of a category a member gives what the category is made from: a body, or a directory, which has no type here. */
function serverTold({ registry, points }: Snapshot): readonly Told[] {
  const takes = new Map(points.map(each => [each.name, each]))
  const bodies = new Map(
    registry.placed.flatMap(({ point, item }) => {
      if (point !== 'assets.categories') return []
      const told = item as Category
      return [[told.point, told.contract.shape] as const]
    }),
  )
  return registry.placed.flatMap(({ point, key, item }) => {
    if (point !== CATALOG) return []
    const known = takes.get(key)
    if (known === undefined || known.closed !== undefined || known.takes === 'directory') return []
    const { title = key, item: takesItem } = item as Contract
    const shape = bodies.has(key) ? bodies.get(key) : parsed(takesItem.shape)
    return [{ name: key, title, kind: known.takes === 'data' ? 'data' : 'code', shape }]
  })
}

function clientTold({ client }: Snapshot): readonly Told[] {
  return (client?.points ?? []).flatMap(({ name, contract }) => {
    if (contract === undefined || contract.scopes !== undefined) return []
    const title = (contract as Readonly<{ title?: string }>).title ?? name
    return [{ name, title, kind: contract.item.kind, shape: parsed(contract.item.shape) }]
  })
}

function handedOf({ client }: Snapshot): string {
  const entries = client?.entries ?? []
  const top = entries.filter(({ name }) => !name.includes('.'))
  const inner = (name: string) => entries.filter(each => each.name.startsWith(`${name}.`))
  return top
    .map(({ name, says }) => {
      const parts = inner(name)
        .filter(each => !each.name.slice(name.length + 1).includes('.') && each.kind !== 'type')
        .map(
          each => `${noted(each.says, '    ')}    ${keyOf(each.name.slice(name.length + 1))}: any`,
        )
      const type =
        parts.length === 0 ? 'any' : `{\n${parts.join('\n')}\n    [name: string]: any\n  }`
      return `${noted(says, '  ')}  ${keyOf(name)}: ${type}`
    })
    .join('\n')
}

const data = ({ kind }: Told): boolean => kind === 'data'
const code = (told: Told): boolean => !data(told)

/** The types of one omne: what each open point takes, and what a module of the interface is handed. */
export function declarationsOf(snapshot: Snapshot): string {
  const server = serverTold(snapshot)
  const client = clientTold(snapshot)
  return [
    `// Made from the trees of omne at ${snapshot.commit}. Do not edit: take a newer kit.`,
    'export type Json = string | number | boolean | null | Json[] | { [key: string]: Json }',
    '/** A value the application gives or takes whole; it is named and not looked into. */',
    'export type Opaque<Name extends string> = any & { readonly __opaque?: Name }',
    '',
    interfaceOf(
      'ServerData',
      'What a member with data gives, by the point of the server.',
      server.filter(data),
    ),
    interfaceOf(
      'ServerItems',
      'What the item of a member with a module is, by the point of the server. A point with a form of its own for plugins says what the module gives in: omne ext show <point>.',
      server.filter(code),
    ),
    interfaceOf(
      'ClientData',
      'What a member with data gives, by the point of the interface.',
      client.filter(data),
    ),
    interfaceOf(
      'ClientItems',
      'What the export of a module gives back, by the point of the interface.',
      client.filter(code),
    ),
    `/** What a module of the interface is handed. */\nexport interface Handed {\n${handedOf(snapshot)}\n  [name: string]: any\n}\n`,
    '/** The export of a module on a point of the interface. */',
    'export type ClientModule<Point extends keyof ClientItems> = (handed: Handed) => ClientItems[Point]',
    '',
  ].join('\n')
}
