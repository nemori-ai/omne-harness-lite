import {
  bindDirectoryPath,
  type Bound,
  type Json,
  type OperationSpec,
} from '@omne-harness/drb-contract'

type JsonObject = { readonly [key: string]: Json }

const REFUSED = {
  empty: 'path is empty',
  nul: 'path has a NUL character',
  absolute: 'path is absolute; give it relative to this member',
  outside: 'path leaves this member by ..',
  'scope-root': 'path names the root of this member itself',
} as const

const text = { type: 'string' }
const count = { type: 'integer', minimum: 0 }
const positive = { type: 'integer', minimum: 1 }
const pathField = {
  type: 'string',
  description: 'Relative to the directory of this member.',
}

type Shape = Readonly<{
  name: string
  summary: string
  command: string
  /** False: a path left out means the directory of the member itself. */
  pathRequired: boolean
  fields: Readonly<Record<string, object>>
  required: readonly string[]
  fixed?: JsonObject
  conditions?: readonly string[]
}>

const SHAPES: readonly Shape[] = [
  {
    name: 'find',
    summary:
      'Find names or file content under this member; next_offset and truncated tell when more is left.',
    command: 'find',
    pathRequired: false,
    fields: {
      pattern: text,
      match: { enum: ['name', 'content'] },
      recursive: { type: 'boolean' },
      offset: count,
      limit: positive,
    },
    required: ['pattern', 'match'],
  },
  {
    name: 'list',
    summary:
      'List the entries of a directory under this member; next_offset tells where the rest begins.',
    command: 'list',
    pathRequired: false,
    fields: { offset: count, limit: positive },
    required: [],
  },
  {
    name: 'read',
    summary:
      'Read a UTF-8 text file under this member, with its version; next_offset_bytes and eof tell when the file goes on.',
    command: 'read',
    pathRequired: true,
    fields: { offset_bytes: count, limit_bytes: positive },
    required: [],
  },
  {
    name: 'create',
    summary: 'Create a new UTF-8 text file under this member.',
    command: 'write',
    pathRequired: true,
    fields: { text, parents: { type: 'boolean' } },
    required: ['text'],
    fixed: { mode: 'create' },
  },
  {
    name: 'replace',
    summary: 'Replace a file under this member, only at the version read before.',
    command: 'write',
    pathRequired: true,
    fields: { text, expected_version: text },
    required: ['text', 'expected_version'],
    fixed: { mode: 'replace' },
    conditions: ['expected_version'],
  },
]

const refuse = (reason: string): Bound => ({ ok: false, reason })
const isObject = (value: Json): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function bindShape(shape: Shape, root: string, input: Json): Bound {
  if (!isObject(input)) return refuse('the input is an object of named fields')
  const unknown = Object.keys(input).filter(key => key !== 'path' && !(key in shape.fields))
  if (unknown.length > 0) return refuse(`${shape.name} has no field ${unknown.join(', ')}`)
  const missing = shape.required.filter(key => input[key] === undefined)
  if (missing.length > 0) return refuse(`${shape.name} needs ${missing.join(', ')}`)
  const path = input['path']
  if (path === undefined) {
    if (shape.pathRequired) return refuse(`${shape.name} needs path`)
    return { ok: true, arguments: { ...input, ...shape.fixed, path: root } }
  }
  if (typeof path !== 'string') return refuse('path is text')
  const bound = bindDirectoryPath(root, path)
  if (!bound.ok) return refuse(REFUSED[bound.reason])
  return { ok: true, arguments: { ...input, ...shape.fixed, path: bound.path } }
}

/** The operations of one workspace member, each handed to the file tool with paths bound under `root`. */
export function fileOperations(root: string): readonly OperationSpec[] {
  return SHAPES.map(shape => ({
    name: shape.name,
    summary: shape.summary,
    parameters: {
      type: 'object',
      properties: { path: pathField, ...shape.fields } as JsonObject,
      required: [...(shape.pathRequired ? ['path'] : []), ...shape.required],
      additionalProperties: false,
    },
    target: { tool: 'Files', command: shape.command },
    bind: input => bindShape(shape, root, input),
    effect: 'internal',
    ...(shape.conditions === undefined ? {} : { conditions: shape.conditions }),
  }))
}
