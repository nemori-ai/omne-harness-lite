import { z } from 'zod'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  argumentProblems,
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'

export const extensionsAdoption = describedAdoption({
  owner: '@omne-harness/assets-tools',
  name: 'extensions-protocol',
  revision: '1',
  changes: 'One declaration over the management and publishing services of the assets.',
})
const vocabulary = describedAdoption({
  owner: '@omne-harness/assets-tools',
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
export const limits = {
  maxBytes: 262_144,
  maxDepth: 32,
  maxItems: 4096,
  maxMembers: 1024,
  maxStringLength: 65_536,
  maxNumberLength: 32,
}

export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('OmneExtensions protocol JSON is not bounded')
  return read.value
}

export const extensionsCommandNames = [
  'help',
  'categories',
  'list',
  'show',
  'export',
  'impact',
  'publish',
  'install',
  'enable',
  'disable',
  'remove',
  'result',
  'settings',
  'configure',
  'clear-data',
] as const
export type ExtensionsCommandName = (typeof extensionsCommandNames)[number]

/** Category and name are open strings: they are checked against what exists at the call, never against a list here. */
const name = z.string().min(1).max(200)
const id = z.string().min(1).max(200)
const path = z.string().min(1).max(1000)
const held = z.strictObject({ id, category: name, name })
/** What one brings, from the most a person is asked about to the least (AS-31). */
export const BRINGS = ['leave', 'source', 'code', 'data'] as const
export type Brings = (typeof BRINGS)[number]
const brings = z.enum(BRINGS).optional()

const KEY =
  'Goes with available true. For a kind of file: its ending with the dot, such as .drawio. For anything else: the key as list shows it.'

const shapes = {
  help: z.strictObject({
    name: z.enum(extensionsCommandNames).optional(),
    category: name.optional(),
  }),
  categories: z.strictObject({}),
  list: z.strictObject({
    category: name.optional(),
    after: z.string().min(1).max(400).optional(),
    limit: z.int().min(1).max(100).optional(),
    available: z.boolean().optional(),
    key: name.optional(),
  }),
  show: z.strictObject({ category: name, name }),
  export: z.strictObject({ category: name, name, dir: path }),
  impact: z.strictObject({
    category: name,
    dir: path.optional(),
    name: name.optional(),
    change: z.enum(['publish', 'enable', 'disable', 'remove']).optional(),
  }),
  publish: z.strictObject({
    id,
    category: name,
    name,
    dir: path.optional(),
    data: z.unknown().optional(),
    brings,
  }),
  install: z.strictObject({ id, name, replace: z.boolean().optional() }),
  enable: z.strictObject({ id, category: name, name, brings }),
  disable: held,
  remove: held,
  result: z.strictObject({ id }),
  settings: z.strictObject({ category: name, name }),
  configure: z.strictObject({
    id,
    category: name,
    name,
    item: name,
    value: z.unknown().optional(),
    clear: z.boolean().optional(),
  }),
  'clear-data': z.strictObject({ category: name, name }),
} as const satisfies Record<ExtensionsCommandName, z.ZodType>

export type ExtensionsArguments = {
  [K in ExtensionsCommandName]: Readonly<{ command: K; params: z.output<(typeof shapes)[K]> }>
}[ExtensionsCommandName]
export type ArgumentsOf<K extends ExtensionsCommandName> = Extract<
  ExtensionsArguments,
  { command: K }
>

export const extensionsSummaries: Readonly<Record<ExtensionsCommandName, string>> = {
  help: 'Read command usage. With publish and a category: the layout that category asks for.',
  categories: 'List supported extension categories and how each one is authored.',
  list: 'List extensions held by this tenant in one category. With available true: those that came with this deployment and are ready to install; key finds one by what it is for; a kind of file is written with its dot, such as .drawio.',
  show: 'Inspect one held extension: version, enabled state, origin, placements with in-effect status/reasons, and any stored data.',
  export: 'Write the files of a held extension into a workspace directory for editing.',
  impact: 'Preview contribution changes before publish, enable, disable, or remove.',
  publish:
    'Publish and hold a new version from dir or data (new holdings start enabled; existing holdings keep their enabled state).',
  install:
    'Install one that came with this deployment, found with list and available true. No files are written and nothing is fetched. replace true takes the place of another version held under the name.',
  enable: 'Enable a held extension immediately.',
  disable: 'Disable a held extension while keeping it.',
  remove: 'Remove a held extension.',
  result: 'Recall the outcome of a prior publish, install, enable, disable, or remove by id.',
  settings: 'List ordinary settings and secret presence of a held extension.',
  configure: 'Write or clear one ordinary setting of a held extension.',
  'clear-data':
    'Delete all tenant data stored by one extension in a category whose extensions keep data, even if no longer held (irreversible).',
}

export function extensionsContract(command: ExtensionsCommandName): ParameterContract {
  const document = z.toJSONSchema(shapes[command])
  const { $schema: _dialect, ...schema } = document as Record<string, unknown>
  const descriptions = command === 'list' ? [{ path: 'key', text: KEY }] : []
  return { schema: tree(schema), vocabulary, descriptions }
}

const strictJson = createDefaultParameterCodec(limits)

/** Parses one command's params. A field the command does not have is invalid: it is never dropped silently. */
export function extensionsParameterCodec(
  command: ExtensionsCommandName,
): ParameterCodec<ExtensionsArguments> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: extensionsAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const value: unknown = JSON.parse(writeJsonText(read.ok))
      const parsed = shapes[command].safeParse(value)
      if (!parsed.success) {
        const problems = argumentProblems(parsed.error.issues, value)
        return fail({ kind: 'invalid', reason: 'arguments', problems })
      }
      return succeed({ command, params: parsed.data } as ExtensionsArguments)
    },
  }
}
