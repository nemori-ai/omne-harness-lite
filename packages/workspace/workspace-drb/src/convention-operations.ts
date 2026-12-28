import {
  bindDirectoryPath,
  type Bound,
  type Json,
  type OperationSpec,
} from '@omne-harness/drb-contract'
import type {
  ConventionName,
  ConventionOperation,
  InstanceId,
  RelativePath,
} from '@omne-harness/workspace-contract'
import { isObject, refuse, REFUSED, type JsonObject } from './operations.ts'

/** How the tool command an operation names stands for the asker now. `missing`: it cannot be called for them, and what makes it so that it can. */
export type ConventionTarget =
  | Readonly<{ kind: 'open'; parameters: Json }>
  | Readonly<{ kind: 'missing'; parameters: Json | null; condition: string; next: string }>

/** The convention in effect at a directory of an instance, with the operations it brings. In place of it null: there is none, it brings nothing, or that cannot be told. */
export type ConventionBrought = Readonly<{
  convention: ConventionName
  title: string
  operations: readonly Readonly<{ operation: ConventionOperation; target: ConventionTarget }>[]
}>

const HERE = 'Here it is relative to the directory of this member.'

const fieldsOf = (value: Json | undefined): JsonObject =>
  value !== undefined && isObject(value) ? value : {}

function toldAsPath(field: Json): Json {
  if (!isObject(field)) return field
  const { description } = field
  const said = typeof description === 'string' && description !== '' ? `${description} ` : ''
  return { ...field, description: `${said}${HERE}` }
}

/** What the command takes, without the two the member fills in. */
function parametersOf({ fills, paths }: ConventionOperation, parameters: Json | null): Json {
  const { properties, required, ...rest } = fieldsOf(parameters ?? undefined)
  const filled = [fills.instance, fills.directory]
  const left = Object.entries(fieldsOf(properties)).filter(([name]) => !filled.includes(name))
  return {
    type: 'object',
    ...rest,
    properties: Object.fromEntries(
      left.map(([name, field]) => [name, paths.includes(name) ? toldAsPath(field) : field]),
    ),
    ...(Array.isArray(required) && {
      required: required.filter(name => typeof name !== 'string' || !filled.includes(name)),
    }),
  }
}

type PathWithin = Readonly<{ ok: true; path: Json }> | Extract<Bound, { ok: false }>

function pathWithin(name: string, given: Json): PathWithin {
  if (Array.isArray(given)) {
    const each = (given as readonly Json[]).map(one => pathWithin(name, one))
    const wrong = each.find(one => !one.ok)
    return wrong ?? { ok: true, path: each.map(one => (one.ok ? one.path : null)) }
  }
  if (typeof given !== 'string') return refuse(`${name} is text`)
  const bound = bindDirectoryPath('.', given)
  return bound.ok
    ? { ok: true, path: bound.path.slice('./'.length) }
    : refuse(`${name}: ${REFUSED[bound.reason]}`)
}

type Member = Readonly<{ instance: InstanceId; directory: RelativePath }>

function bindOperation(operation: ConventionOperation, member: Member, input: Json): Bound {
  const { name, fills, requires, paths } = operation
  if (!isObject(input)) return refuse('the input is an object of named fields')
  const filled = [fills.instance, fills.directory].filter(key => key in input)
  if (filled.length > 0)
    return refuse(`${name} has no field ${filled.join(', ')}: this member fills it in`)
  const lacking = requires.filter(key => input[key] === undefined)
  if (lacking.length > 0) return refuse(`${name} needs ${lacking.join(', ')}`)
  const within: Record<string, Json> = {}
  for (const key of paths) {
    const given = input[key]
    if (given === undefined) continue
    const bound = pathWithin(key, given)
    if (!bound.ok) return bound
    within[key] = bound.path
  }
  return {
    ok: true,
    arguments: {
      ...input,
      ...within,
      [fills.instance]: member.instance,
      [fills.directory]: member.directory,
    },
  }
}

/** Free among the names before it, and one that <member>.<operation> can be split at: a dot ends the member. */
function nameFor(wanted: string, convention: string, taken: ReadonlySet<string>): string | null {
  const plain = wanted.replaceAll('.', '-')
  return [plain, `${convention}-${plain}`].find(name => name !== '' && !taken.has(name)) ?? null
}

/** The operations a convention brings to a member, each handed to the command it names with the member's instance and directory filled in. */
export function conventionOperations(
  { convention, title, operations }: ConventionBrought,
  member: Member,
  before: readonly OperationSpec[],
): readonly OperationSpec[] {
  const taken = new Set(before.map(({ name }) => name))
  return operations.flatMap(({ operation, target }) => {
    const name = nameFor(operation.name, convention, taken)
    if (name === null) return []
    taken.add(name)
    const lacks =
      target.kind === 'missing' ? `missing condition: ${target.condition}. ${target.next}` : null
    const summary = `${operation.says} Brought by the convention ${title} of this directory.`
    return [
      {
        name,
        summary: lacks === null ? summary : `${summary} Not now: ${lacks}.`,
        parameters: parametersOf(operation, target.parameters),
        target: { tool: operation.tool, command: operation.command },
        bind: (input: Json) =>
          lacks === null ? bindOperation({ ...operation, name }, member, input) : refuse(lacks),
        effect: operation.effect,
        ...(operation.requires.length === 0 ? {} : { conditions: operation.requires }),
      },
    ]
  })
}
