import {
  readBodyText,
  type JsonValue,
  type PackageLayout,
  type PackageReader,
} from '@omne-harness/assets'
import { fail, succeed } from '@omne-harness/operation-result'
import { boundText, DECLARATION_LIMITS } from './check.ts'
import {
  entryText,
  frontmatterFields,
  said,
  splitFrontmatter,
  type Fields,
  type Read,
} from './frontmatter.ts'
import { notInCallsProblem } from './call-parts.ts'
import { AGENT_TYPES } from './definition.ts'
import { defaultModelProblem, inheritProblem } from './inheritance.ts'
import { instructionsProblem } from './judge-definition.ts'
import { definitionExtensionsProblem } from './judge-extensions.ts'
import { definitionLoopsProblem } from './loop-name.ts'

export const AGENT_FILE = 'AGENT.md'

const AGENT_PACKAGE_LIMITS = Object.freeze({
  files: 16,
  fileBytes: 256 * 1024,
  totalBytes: 256 * 1024,
})

const FIELDS = [
  'name',
  'summary',
  'type',
  'references',
  'attributes',
  'permissionBounds',
  'defaultLoop',
  'allowedLoops',
  'defaultModel',
  'inherit',
  'extensions',
  'notInCalls',
] as const
const INSTRUCTIONS_ID = 'instructions'
function typeProblem(type: unknown): string | undefined {
  return type === undefined || AGENT_TYPES.some(known => known === type)
    ? undefined
    : `${AGENT_FILE}: type is ${JSON.stringify(type)}; write master or non-master, or leave type out for non-master`
}

const REFERENCE_KEYS = ['category', 'name', 'resident', 'optional']
const isMark = (value: unknown) => value === undefined || typeof value === 'boolean'

function referenceOf(value: unknown): object | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { category, name, resident, optional } = value as Record<string, unknown>
  const known = Object.keys(value).every(key => REFERENCE_KEYS.includes(key))
  if (!known || typeof category !== 'string' || typeof name !== 'string') return undefined
  if (!isMark(resident) || !isMark(optional)) return undefined
  return { capability: { category, name }, resident, optional }
}

function referencesOf(value: unknown): Read<readonly object[]> {
  if (value === undefined) return succeed([])
  if (!Array.isArray(value)) return said(`${AGENT_FILE}: references is not a list`)
  const references: object[] = []
  for (const [index, item] of value.entries()) {
    const reference = referenceOf(item)
    if (reference === undefined)
      return said(
        `${AGENT_FILE}: references[${String(index)}] is not {category, name, resident?, optional?} with category and name as text, and resident and optional as true or false`,
      )
    references.push(reference)
  }
  return succeed(references)
}

function attributesOf(value: unknown): Read<readonly object[]> {
  if (value === undefined) return succeed([])
  if (!Array.isArray(value) || value.some(item => typeof item !== 'string'))
    return said(`${AGENT_FILE}: attributes is not a list of names`)
  return succeed(value.map(item => ({ item: item as string })))
}

function instructionsOf(rest: string, notInCalls: unknown): Read<readonly object[] | undefined> {
  const text = rest.trim()
  const parts = notInCallsProblem(text, notInCalls)
  if (parts !== undefined) return said(`${AGENT_FILE}: ${parts}`)
  if (text === '') return succeed(undefined)
  const sections = [{ id: INSTRUCTIONS_ID, text, notInCalls }]
  const problem = instructionsProblem(sections)
  if (problem === undefined) return succeed(sections)
  const bytes = /text: (\d+) UTF-8 bytes exceed (\d+)$/u.exec(problem)
  const detail =
    bytes === null
      ? problem.replace(/^instructions\[0\]\.text: /u, '')
      : `is ${bytes[1]!} UTF-8 bytes, more than ${bytes[2]!}`
  return said(`${AGENT_FILE}: the text after the frontmatter ${detail}`)
}

/** The body every definition has, from the fields of the frontmatter and the text after it. A field left out stays out. */
function project(fields: Fields, rest: string): Read<JsonValue> {
  const { name, summary, type = 'non-master', permissionBounds } = fields
  const { defaultLoop, allowedLoops, defaultModel, inherit, extensions } = fields
  if (typeof name !== 'string') return said(`${AGENT_FILE}: name is missing or is not text`)
  if (typeof summary !== 'string') return said(`${AGENT_FILE}: summary is missing or is not text`)
  const wrongType = typeProblem(type)
  if (wrongType !== undefined) return said(wrongType)
  const references = referencesOf(fields['references'])
  if (!('ok' in references)) return references
  const attributes = attributesOf(fields['attributes'])
  if (!('ok' in attributes)) return attributes
  const instructions = instructionsOf(rest, fields['notInCalls'])
  if (!('ok' in instructions)) return instructions
  const problem =
    definitionLoopsProblem(defaultLoop, allowedLoops) ??
    defaultModelProblem(defaultModel) ??
    inheritProblem(inherit) ??
    definitionExtensionsProblem(extensions)
  if (problem !== undefined) return said(`${AGENT_FILE}: ${problem}`)
  const body = readBodyText(
    JSON.stringify({
      name,
      type,
      summary,
      references: references.ok,
      attributes: attributes.ok,
      instructions: instructions.ok,
      permissionBounds,
      defaultLoop,
      allowedLoops,
      defaultModel,
      inherit,
      extensions,
    }),
    DECLARATION_LIMITS,
  )
  if (body.kind === 'ok') return succeed(body.value)
  return said(
    body.kind === 'budget'
      ? `${AGENT_FILE}: the definition is over a limit: ${boundText(body.name, DECLARATION_LIMITS)}`
      : `${AGENT_FILE}: the definition cannot be kept as JSON`,
  )
}

async function inspect(pkg: PackageReader): Promise<Read<JsonValue>> {
  const manifest = await pkg.manifest()
  if (!('ok' in manifest)) return fail({ kind: 'source-failed', failure: manifest.failure })
  const entry = manifest.ok.entries.find(each => each.path === AGENT_FILE)
  if (entry === undefined) return said(`the directory has no ${AGENT_FILE} at its root`)
  const other = manifest.ok.entries.find(each => each.path !== AGENT_FILE)
  if (other !== undefined)
    return said(`a definition is the one file ${AGENT_FILE}; the directory also has ${other.path}`)
  const text = await entryText(pkg, entry)
  if (!('ok' in text)) return text
  const parts = splitFrontmatter(text.ok)
  if (parts === undefined)
    return said(
      `${AGENT_FILE} has no frontmatter: it starts with a line of three dashes, then the fields, then a line of three dashes`,
    )
  const fields = frontmatterFields(AGENT_FILE, parts.yaml, FIELDS)
  return 'ok' in fields ? project(fields.ok, parts.rest) : fields
}

export const agentDefinitionLayout: PackageLayout = Object.freeze({
  namespace: 'agents',
  limits: AGENT_PACKAGE_LIMITS,
  inspect,
})
