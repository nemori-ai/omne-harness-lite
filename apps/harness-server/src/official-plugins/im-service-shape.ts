import type { ImHost } from '@omne-harness/im-plugin/cordis'

type Services = Extract<
  Awaited<ReturnType<ReturnType<ImHost['services']>['list']>>,
  { kind: 'read' }
>['value']
export type ServiceAction = Services[number]['actions'][number]
type Schema = Readonly<Record<string, unknown>>
export const objectOf = (value: unknown): Schema | null =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Schema) : null

const SAID = 400
export const oneLine = (value: unknown): string =>
  typeof value === 'string' ? [...value.replace(/\s+/gu, ' ').trim()].slice(0, SAID).join('') : ''

const SIMPLE = new Set<unknown>(['string', 'number', 'integer', 'boolean', 'null'])
/** What is declared of a value: fields, a list of such, a word or a number, or nothing that says what may stand in it. */
function shapeOf(schema: unknown) {
  const declared = objectOf(schema)
  const fields = objectOf(declared?.['properties'])
  if (fields !== null) return { kind: 'fields', fields } as const
  const items = objectOf(declared?.['items'])
  if (items !== null) return { kind: 'list', items } as const
  const types = [declared?.['type']].flat()
  const isSimple = types.every(type => SIMPLE.has(type)) || Array.isArray(declared?.['enum'])
  return { kind: isSimple ? 'simple' : 'open' } as const
}

/** Every field that may come back, each with what the service says of it; `x.*` is whatever it puts in x without having said what. Null: it says nothing of what comes back. */
export function givesIn(schema: unknown): ServiceAction['gives'] {
  const inside = (inner: unknown, at: string): NonNullable<ServiceAction['gives']> => {
    const shape = shapeOf(inner)
    switch (shape.kind) {
      case 'fields':
        return Object.entries(shape.fields).flatMap(([name, each]) => {
          const field = at === '' ? name : `${at}.${name}`
          return [{ field, says: oneLine(objectOf(each)?.['description']) }, ...inside(each, field)]
        })
      case 'list':
        return inside(shape.items, `${at}[]`)
      case 'simple':
        return []
      case 'open':
        return [{ field: `${at}.*`, says: '' }]
    }
  }
  return shapeOf(schema).kind === 'open' ? null : inside(schema, '')
}

/** What came back, with nothing in it that `givesIn` does not list: a service may send more than it declares, and the person opened what was listed. Undefined: it is not of that shape at all. */
export function onlyListed(schema: unknown, value: unknown): unknown {
  const shape = shapeOf(schema)
  switch (shape.kind) {
    case 'fields': {
      const given = objectOf(value)
      if (given === null) return value === null ? null : undefined
      const kept = Object.entries(shape.fields).flatMap(([name, each]) => {
        if (!Object.hasOwn(given, name)) return []
        const one = onlyListed(each, given[name])
        return one === undefined ? [] : [[name, one] as const]
      })
      return Object.fromEntries(kept)
    }
    case 'list':
      return Array.isArray(value)
        ? value.map(each => onlyListed(shape.items, each)).filter(each => each !== undefined)
        : value === null
          ? null
          : undefined
    case 'simple':
      return typeof value === 'object' && value !== null ? undefined : value
    case 'open':
      return value
  }
}
