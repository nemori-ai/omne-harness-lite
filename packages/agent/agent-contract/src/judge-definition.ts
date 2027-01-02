import { PermissionUpperBoundsSchema, definePermissionUpperBounds } from '@omne-harness/permissions'
import { z } from 'zod'
import { notInCallsProblem } from './call-parts.ts'
import { checkJson, copyPlain } from './check.ts'
import {
  AGENT_TYPES,
  ATTRIBUTE_ITEMS,
  INSTRUCTION_LIMITS,
  SUMMARY_LIMITS,
  attributeItem,
  type AgentDefinition,
  type AssetReference,
  type AttributeItem,
  type InstructionSection,
} from './definition.ts'
import { refused, type Judgment, type RefusalReason } from './judgment.ts'
import { definitionLoopsProblem } from './loop-name.ts'
import {
  defaultModelProblem,
  inheritProblem,
  type DefaultModel,
  type Inheritance,
} from './inheritance.ts'
import { letThroughProblem, type LetThroughRequest } from './let-through.ts'

const reference = z.strictObject({
  capability: z.strictObject({
    category: z.string().min(1),
    name: z.string().min(1),
  }),
  resident: z.boolean().optional(),
  optional: z.boolean().optional(),
})

const attribute = z.strictObject({
  item: z.enum(ATTRIBUTE_ITEMS),
})

const instruction = z.strictObject({
  id: z.string().min(1),
  text: z.string().min(1),
  notInCalls: z.array(z.string()).optional(),
})

const definition = z.strictObject({
  category: z.literal('AgentDefinition'),
  name: z.string().min(1),
  type: z.enum(AGENT_TYPES),
  summary: z.string().min(1),
  references: z.array(reference),
  attributes: z.array(attribute),
  instructions: z.array(instruction).min(1).max(INSTRUCTION_LIMITS.maxSections).optional(),
  permissionBounds: PermissionUpperBoundsSchema.optional(),
  defaultLoop: z.string().optional(),
  allowedLoops: z.array(z.string()).optional(),
  // These are judged by their own rules below, which say what is wrong in words.
  defaultModel: z.unknown().optional(),
  inherit: z.unknown().optional(),
  letThrough: z.unknown().optional(),
})

type Parsed = z.output<typeof definition>

function copyReference({
  capability: { category, name },
  resident,
  optional,
}: Parsed['references'][number]): AssetReference {
  return Object.freeze({
    capability: Object.freeze({ category, name }),
    ...(resident === undefined ? {} : { resident }),
    ...(optional === undefined ? {} : { optional }),
  })
}

function readData(value: unknown, path: readonly (string | number)[]): unknown {
  let current = value
  for (const segment of path) {
    if (typeof current !== 'object' || current === null) return undefined
    const description = Object.getOwnPropertyDescriptor(current, segment)
    if (
      description === undefined ||
      typeof description.get === 'function' ||
      typeof description.set === 'function'
    ) {
      return undefined
    }
    current = description.value
  }
  return current
}

function issueReason(path: readonly (string | number)[], value: unknown): RefusalReason {
  const attributesAt = path.indexOf('attributes')
  if (attributesAt < 0) return 'malformed'
  const itemIndex = path.indexOf('item', attributesAt + 1)
  if (itemIndex < 0) return 'malformed'
  const item = readData(value, path.slice(0, itemIndex + 1))
  if (typeof item === 'string' && attributeItem(item) === undefined) return 'unknown-attribute'
  return 'malformed'
}

const utf8 = new TextEncoder()

function utf8Length(text: string): number {
  return utf8.encode(text).byteLength
}

export function instructionsProblem(
  sections: readonly Readonly<{ id: string; text: string; notInCalls?: unknown }>[],
): string | undefined {
  const ids = new Set<string>()
  for (const [index, section] of sections.entries()) {
    const at = `instructions[${index}]`
    if (!INSTRUCTION_LIMITS.idPattern.test(section.id))
      return `${at}.id: "${section.id}" does not match ${INSTRUCTION_LIMITS.idPattern.source}`
    if (ids.has(section.id)) return `${at}.id: "${section.id}" repeats an earlier section id`
    ids.add(section.id)
    const bytes = utf8Length(section.text)
    if (bytes > INSTRUCTION_LIMITS.maxSectionBytes)
      return `${at}.text: ${bytes} UTF-8 bytes exceed ${INSTRUCTION_LIMITS.maxSectionBytes}`
    if (section.text.includes('{{'))
      return `${at}.text: contains "{{", which the prompt renderer reads as a variable reference`
    const parts = notInCallsProblem(section.text, section.notInCalls)
    if (parts !== undefined) return `${at}: ${parts}`
  }
  return undefined
}

export function summaryProblem(summary: string): string | undefined {
  if (summary.trim() === '') return 'summary: says nothing'
  const bytes = utf8Length(summary)
  return bytes > SUMMARY_LIMITS.maxBytes
    ? `summary: ${bytes} UTF-8 bytes exceed ${SUMMARY_LIMITS.maxBytes}`
    : undefined
}

function copyInstructions(
  sections: Parsed['instructions'],
): Readonly<{ instructions?: readonly InstructionSection[] }> {
  if (sections === undefined) return {}
  return {
    instructions: Object.freeze(
      sections.map(({ id, text, notInCalls }) =>
        Object.freeze({
          id,
          text,
          ...(notInCalls === undefined ? {} : { notInCalls: Object.freeze([...notInCalls]) }),
        }),
      ),
    ),
  }
}

/** The fields judged by their own rules, once those have found nothing wrong. */
function writtenDefaults(
  parsed: Parsed,
): Pick<AgentDefinition, 'defaultModel' | 'inherit' | 'letThrough'> {
  const letThrough = parsed.letThrough as readonly LetThroughRequest[] | undefined
  const defaultModel = parsed.defaultModel as DefaultModel | undefined
  const inherit = parsed.inherit as Inheritance | undefined
  return {
    ...(letThrough === undefined
      ? {}
      : { letThrough: Object.freeze(letThrough.map(each => Object.freeze({ ...each }))) }),
    ...(defaultModel === undefined ? {} : { defaultModel: Object.freeze({ ...defaultModel }) }),
    ...(inherit === undefined
      ? {}
      : {
          inherit: Object.freeze({
            ...inherit,
            categories: Object.freeze([...inherit.categories]),
          }),
        }),
  }
}

function writtenLoops({ defaultLoop, allowedLoops }: Parsed) {
  return {
    ...(defaultLoop === undefined ? {} : { defaultLoop }),
    ...(allowedLoops === undefined ? {} : { allowedLoops: Object.freeze([...allowedLoops]) }),
  }
}

/** What is wrong with what the shape alone does not say, in words. */
const writtenProblem = (parsed: Parsed): string | undefined =>
  summaryProblem(parsed.summary) ??
  (parsed.instructions === undefined ? undefined : instructionsProblem(parsed.instructions)) ??
  definitionLoopsProblem(parsed.defaultLoop, parsed.allowedLoops) ??
  defaultModelProblem(parsed.defaultModel) ??
  inheritProblem(parsed.inherit) ??
  letThroughProblem(parsed.letThrough)

function acceptDefinition(parsed: Parsed): Judgment<AgentDefinition> {
  const seen = new Set<string>()
  for (const referenceValue of parsed.references) {
    const key = JSON.stringify([referenceValue.capability.category, referenceValue.capability.name])
    if (seen.has(key)) return refused('duplicate-capability')
    seen.add(key)
  }
  const items = new Set<AttributeItem>()
  for (const declaration of parsed.attributes) {
    if (items.has(declaration.item)) return refused('malformed')
    items.add(declaration.item)
  }
  const problem = writtenProblem(parsed)
  if (problem !== undefined) return refused('malformed', problem)
  const bounds =
    parsed.permissionBounds === undefined
      ? undefined
      : definePermissionUpperBounds(parsed.permissionBounds)
  if (bounds?.kind === 'invalid-input')
    return refused('malformed', 'Invalid permission upper bounds')
  return {
    kind: 'accepted',
    value: Object.freeze({
      category: 'AgentDefinition',
      name: parsed.name,
      type: parsed.type,
      summary: parsed.summary,
      references: Object.freeze(parsed.references.map(copyReference)),
      attributes: Object.freeze(
        parsed.attributes.map(declaration => Object.freeze({ item: declaration.item })),
      ),
      ...copyInstructions(parsed.instructions),
      ...(bounds === undefined ? {} : { permissionBounds: bounds.bounds }),
      ...writtenLoops(parsed),
      ...writtenDefaults(parsed),
    }),
  }
}

export async function judgeAgentDefinition(value: unknown): Promise<Judgment<AgentDefinition>> {
  const copied = copyPlain(value)
  if (!copied.ok) return refused(copied.reason, copied.detail)
  const checked = await checkJson<Parsed>('agent.definition', definition, copied.value)
  switch (checked.kind) {
    case 'local-refusal':
      return refused(checked.reason, checked.detail)
    case 'invalid': {
      const [issue] = checked.issues
      const detail =
        issue.path[0] === 'instructions'
          ? `${issue.path
              .map(segment => (typeof segment === 'number' ? `[${segment}]` : `.${segment}`))
              .join('')
              .slice(1)}: ${issue.code}`
          : undefined
      return refused(issueReason(issue.path, copied.value), detail)
    }
    case 'valid':
      return acceptDefinition(checked.value)
    default: {
      const unreachable: never = checked
      return unreachable
    }
  }
}
