import { writeJsonText } from '@omne-harness/json-text'
import { toolDeclarationOf, type ToolDefinition } from '@omne-harness/tool-contract'
import { describe, expect, it } from 'vitest'
import { releaseDefinitions } from '../../assets/support.ts'

type Schema = Readonly<Record<string, unknown>>
const isSchema = (value: unknown): value is Schema =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const at = (value: unknown, key: string): unknown => (isSchema(value) ? value[key] : undefined)
const listed = (value: unknown): readonly unknown[] => (Array.isArray(value) ? value : [])
const branchesOf = (schema: unknown) => [
  ...listed(at(schema, 'anyOf')),
  ...listed(at(schema, 'oneOf')),
]

const TYPES = ['string', 'number', 'boolean', 'object', 'array', 'null'] as const
const typeOf = (value: unknown) =>
  value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value

/** The types of the values a schema takes; one that says nothing of them takes all. */
function taken(schema: unknown): ReadonlySet<string> {
  const branches = branchesOf(schema)
  if (branches.length > 0) return new Set(branches.flatMap(branch => [...taken(branch)]))
  const all = listed(at(schema, 'allOf')).map(taken)
  if (all.length > 0) return new Set(TYPES.filter(type => all.every(each => each.has(type))))
  if (isSchema(schema) && 'const' in schema) return new Set([typeOf(schema['const'])])
  const values = listed(at(schema, 'enum'))
  if (values.length > 0) return new Set(values.map(typeOf))
  const type = at(schema, 'type')
  const named = typeof type === 'string' ? [type] : listed(type)
  if (named.length > 0)
    return new Set(named.map(name => (name === 'integer' ? 'number' : String(name))))
  return new Set(at(schema, 'properties') === undefined ? TYPES : ['object'])
}

/** The places where a declaration refuses a type the parameters take; null it leaves out on purpose. */
function contradictions(source: unknown, declared: unknown, path: string): readonly string[] {
  const says = taken(declared)
  if ([...taken(source)].some(type => type !== 'null' && !says.has(type))) return [path]
  const fields = at(source, 'properties')
  const shown = at(declared, 'properties')
  const inside =
    isSchema(fields) && isSchema(shown) ? Object.keys(shown).filter(name => name in fields) : []
  return [
    ...inside.flatMap(name => contradictions(at(fields, name), at(shown, name), `${path}.${name}`)),
    ...(at(source, 'items') === undefined || at(declared, 'items') === undefined
      ? []
      : contradictions(at(source, 'items'), at(declared, 'items'), `${path}[]`)),
  ]
}

const formsOf = (schema: unknown): readonly unknown[] => {
  const branches = branchesOf(schema)
  return branches.length === 0 ? [schema] : branches.flatMap(formsOf)
}
const namesOf = (form: unknown) => Object.keys((at(form, 'properties') ?? {}) as object).sort()

function declaredWrong(definition: ToolDefinition): readonly string[] {
  if (definition.kind !== 'commands') return []
  const help = definition.commands.filter(({ name }) => name === 'help')
  return definition.commands.flatMap(command => {
    if (command.name === 'help' || command.parameters.kind !== 'declared') return []
    const source: unknown = JSON.parse(writeJsonText(command.parameters.value.schema))
    // Fields of one name in several commands share one place only where they lie flat.
    const alone = { ...definition, commands: [command, ...help] } as ToolDefinition
    const told = toolDeclarationOf(definition.encoding === 'flat' ? definition : alone)
    const whole: unknown = JSON.parse(writeJsonText(told.argumentsSchema))
    const path = `${definition.name} ${command.name}`
    if (definition.encoding === 'flat') return contradictions(source, whole, path)
    const params = formsOf(at(at(whole, 'properties'), 'params'))
    return formsOf(source).flatMap(form => {
      const names = JSON.stringify(namesOf(form))
      const same = params.find(each => JSON.stringify(namesOf(each)) === names)
      return same === undefined ? [`${path} is not declared`] : contradictions(form, same, path)
    })
  })
}

describe('what a release tool declares of its arguments', () => {
  it('takes every type of value its parameters take', async () => {
    const definitions = await releaseDefinitions()
    expect(definitions.length).toBeGreaterThan(20)
    expect([...new Set(definitions.flatMap(declaredWrong))]).toEqual([])
  })
})
