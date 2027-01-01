import { z } from 'zod'
import {
  adoptionShape,
  checkJson,
  closeCheckDomain,
  copyPlain,
  isRecord,
  openCheckDomain,
  textRefusal,
} from './check.ts'
import { MAX_DEFINITION_EXTENSIONS } from './definition.ts'
import {
  POWERS,
  type Dimension,
  type ErrorPolicy,
  type ExtensionImplementationDeclaration,
  type ExtensionPosition,
  type LoopExtensionDeclaration,
  type NeedDeclaration,
  type Power,
} from './extensions.ts'
import {
  refused,
  refusedAt,
  type BatchJudgment,
  type Judgment,
  type RefusalReason,
} from './judgment.ts'
import { LOOP_POINT_POSITION, isLoopPointPosition } from './loop-definition.ts'
import { AGENT_POINTS, type AgentPoint } from './loop-record.ts'

const ISO_DURATION = /^P(?!$)(\d+Y)?(\d+M)?(\d+W)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+(\.\d+)?S)?)?$/

const BEFORE_POINTS: readonly AgentPoint[] = [
  'before_model_call',
  'before_action',
  'before_terminal',
]

const ERROR_POLICIES = {
  observe: ['ignore'],
  rewrite: ['ignore', 'record'],
  veto: ['ignore', 'record', 'treat_as_veto'],
} as const satisfies Record<Power, readonly ErrorPolicy[]>

const text = z.string().min(1)

const dimension = z.union([
  z.strictObject({ ending: z.enum(['complete_reply', 'failure']) }),
  z.strictObject({ scope: z.enum(['each', 'batch']) }),
])

const implementation = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('builtin'), builtinName: text }),
  z.strictObject({
    kind: z.literal('command'),
    interpreter: text,
    entry: text,
    timeout: z.string().regex(ISO_DURATION),
  }),
])

const need = z.strictObject({ name: text, schema: adoptionShape, required: z.boolean() })

const declaration = z.strictObject({
  name: text,
  position: z.enum(AGENT_POINTS),
  power: z.enum(POWERS),
  source: z.enum(['workspace', 'author']).optional(),
  dimension: dimension.optional(),
  needs: z.array(need).nonempty().optional(),
  implementation,
  onError: z.enum(['ignore', 'record', 'treat_as_veto']).optional(),
  unavailability: z.enum(['skip', 'veto']).optional(),
})

// A package published on its own may name a point a loop declares; its side is the loop's, so is checked when it runs.
const declarationAnywhere = declaration.extend({
  position: z.union([z.enum(AGENT_POINTS), z.string().regex(LOOP_POINT_POSITION)]),
})

type ParsedAt<Where extends string> = Omit<z.output<typeof declaration>, 'position'> &
  Readonly<{ position: Where }>
type Parsed = ParsedAt<ExtensionPosition>

const isAgentPoint = (position: string): position is AgentPoint =>
  (AGENT_POINTS as readonly string[]).includes(position)
const mayBeBefore = (position: ExtensionPosition): boolean =>
  !isAgentPoint(position) || BEFORE_POINTS.includes(position)

function dimensionReason(value: unknown): RefusalReason {
  if (!isRecord(value)) return 'malformed'
  if (value.position !== 'after_model_call' && value.position !== 'after_action')
    return 'dimension-not-allowed'
  if (!isRecord(value.dimension)) return 'malformed'
  if (Reflect.ownKeys(value.dimension).length === 0) return 'dimension-missing'
  return 'malformed'
}

function implementationReason(path: readonly (string | number)[], value: unknown): RefusalReason {
  const missing = path.length === 1 && isRecord(value) && !Object.hasOwn(value, 'implementation')
  return missing ? 'implementation-missing' : 'malformed'
}

function issueReason(path: readonly (string | number)[], value: unknown): RefusalReason {
  switch (path[0]) {
    case 'position':
      return 'unknown-position'
    case 'power':
      return 'unknown-power'
    case 'needs':
      return 'needs-not-allowed'
    case 'onError':
      return 'error-policy-not-allowed'
    case 'unavailability':
      return 'unavailability-not-allowed'
    case 'implementation':
      return implementationReason(path, value)
    case 'dimension':
      return dimensionReason(value)
    default:
      return 'malformed'
  }
}

function dimensionRefusal(value: Parsed): RefusalReason | undefined {
  const field = value.dimension
  switch (value.position) {
    case 'after_model_call':
      return field === undefined || !('ending' in field) ? 'dimension-missing' : undefined
    case 'after_action':
      return field === undefined || !('scope' in field) ? 'dimension-missing' : undefined
    default:
      return field === undefined ? undefined : 'dimension-not-allowed'
  }
}

function needsRefusal(value: Parsed): RefusalReason | undefined {
  const needs = value.needs
  if (needs === undefined) return undefined
  const names = new Set(needs.map(entry => entry.name))
  return names.size === needs.length ? undefined : 'needs-not-allowed'
}

function errorPolicyRefusal(value: Parsed): RefusalReason | undefined {
  const policy = value.onError
  if (policy === undefined) return undefined
  const allowed: readonly ErrorPolicy[] = mayBeBefore(value.position)
    ? ERROR_POLICIES[value.power]
    : ['ignore']
  return allowed.includes(policy) ? undefined : 'error-policy-not-allowed'
}

function unavailabilityRefusal(value: Parsed): RefusalReason | undefined {
  if (value.unavailability !== 'veto') return undefined
  return value.power === 'veto' && mayBeBefore(value.position)
    ? undefined
    : 'unavailability-not-allowed'
}

function combinationRefusal(value: Parsed): RefusalReason | undefined {
  if (value.source === 'workspace' && value.power !== 'observe') return 'power-above-ceiling'
  return (
    dimensionRefusal(value) ??
    needsRefusal(value) ??
    errorPolicyRefusal(value) ??
    unavailabilityRefusal(value)
  )
}

function copyDimension(field: NonNullable<Parsed['dimension']>): Dimension {
  return Object.freeze('ending' in field ? { ending: field.ending } : { scope: field.scope })
}

function copyImplementation(field: Parsed['implementation']): ExtensionImplementationDeclaration {
  if (field.kind === 'builtin')
    return Object.freeze({ kind: 'builtin', builtinName: field.builtinName })
  return Object.freeze({
    kind: 'command',
    interpreter: field.interpreter,
    entry: field.entry,
    timeout: field.timeout,
  })
}

function copyNeed(entry: z.output<typeof need>): NeedDeclaration {
  const { owner, name, revision, digest } = entry.schema
  return Object.freeze({
    name: entry.name,
    schema: Object.freeze({ owner, name, revision, digest }),
    required: entry.required,
  })
}

function needsMember(
  needs: readonly z.output<typeof need>[] | undefined,
): Pick<LoopExtensionDeclaration, 'needs'> {
  const [first, ...rest] = needs ?? []
  return first === undefined
    ? {}
    : { needs: Object.freeze([copyNeed(first), ...rest.map(copyNeed)]) }
}

function acceptedValue<Where extends ExtensionPosition>(
  value: ParsedAt<Where>,
): LoopExtensionDeclaration<Where> {
  return Object.freeze({
    name: value.name,
    position: value.position,
    ...(value.dimension === undefined ? {} : { dimension: copyDimension(value.dimension) }),
    power: value.power,
    ...needsMember(value.needs),
    implementation: copyImplementation(value.implementation),
    ...(value.onError === undefined ? {} : { onError: value.onError }),
    ...(value.unavailability === undefined ? {} : { unavailability: value.unavailability }),
  })
}

function shape<Where extends ExtensionPosition>(
  value: ParsedAt<Where>,
): Judgment<LoopExtensionDeclaration<Where>> {
  const reason = combinationRefusal(value)
  if (reason !== undefined) return refused(reason)
  return { kind: 'accepted', value: acceptedValue(value) }
}

const builtinOnly = (value: ParsedAt<AgentPoint>): boolean =>
  value.implementation.kind === 'builtin' && value.source === undefined

/** What is wrong with the extensions a definition writes, read as plain values. A definition carries no files, so it names built-in ones. */
export function definitionExtensionsProblem(value: unknown): string | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) return 'extensions is not a list'
  if (value.length > MAX_DEFINITION_EXTENSIONS)
    return `extensions has more than ${String(MAX_DEFINITION_EXTENSIONS)} entries`
  const names = new Set<string>()
  for (const [index, item] of value.entries()) {
    const at = `extensions[${String(index)}]`
    const read = declaration.safeParse(item)
    if (!read.success) {
      const path = (read.error.issues[0]?.path ?? []).map(part =>
        typeof part === 'number' ? part : String(part),
      )
      return `${at}: ${issueReason(path, item)}`
    }
    if (!builtinOnly(read.data)) return `${at}: a definition names built-in extensions only`
    const reason = combinationRefusal(read.data)
    if (reason !== undefined) return `${at}: ${reason}`
    if (names.has(read.data.name)) return `${at}: "${read.data.name}" repeats an earlier name`
    names.add(read.data.name)
  }
  return undefined
}

/** The declarations of a definition whose extensions have been judged. */
export const definitionExtensionsOf = (
  value: unknown,
): readonly LoopExtensionDeclaration[] | undefined =>
  value === undefined
    ? undefined
    : Object.freeze(z.array(declaration).parse(value).map(acceptedValue))

type Schema<Where extends ExtensionPosition> = Readonly<{
  id: string
  shape: z.ZodType<ParsedAt<string>>
  /** The positions the shape lets through, as a type. */
  at: (position: string) => position is Where
}>

const AT_AGENT: Schema<AgentPoint> = {
  id: 'agent.loop-extension',
  shape: declaration,
  at: isAgentPoint,
}
const ANYWHERE: Schema<ExtensionPosition> = {
  id: 'agent.loop-extension-anywhere',
  shape: declarationAnywhere,
  at: (position): position is ExtensionPosition =>
    isAgentPoint(position) || isLoopPointPosition(position),
}

async function judgeLoopExtension<Where extends ExtensionPosition>(
  schema: Schema<Where>,
  value: unknown,
  domain?: ReturnType<typeof openCheckDomain>,
): Promise<Judgment<LoopExtensionDeclaration<Where>>> {
  const checked = await checkJson<ParsedAt<string>>(schema.id, schema.shape, value, domain)
  switch (checked.kind) {
    case 'local-refusal':
      return refused(checked.reason, checked.detail)
    case 'invalid':
      return refused(issueReason(checked.issues[0].path, value))
    case 'valid': {
      const { position } = checked.value
      return schema.at(position)
        ? shape({ ...checked.value, position })
        : refused('unknown-position')
    }
    default: {
      const unreachable: never = checked
      return unreachable
    }
  }
}

export async function judgeLoopExtensions(
  value: unknown,
): Promise<BatchJudgment<LoopExtensionDeclaration>> {
  const copied = copyPlain(value)
  if (!copied.ok) return refusedAt(copied.index, copied.reason, copied.detail)
  if (!Array.isArray(copied.value)) return refusedAt(0, 'malformed')
  const unfit = textRefusal(copied.value)
  if (unfit !== undefined) return refusedAt(0, unfit.reason, unfit.detail)
  const items = copied.value
  const domain = openCheckDomain()
  try {
    const accepted: LoopExtensionDeclaration[] = []
    for (let index = 0; index < items.length; index += 1) {
      const judged = await judgeLoopExtension(AT_AGENT, items[index], domain)
      if (judged.kind === 'refused') return refusedAt(index, judged.reason, judged.detail)
      accepted.push(judged.value)
    }
    return { kind: 'accepted', value: Object.freeze(accepted) }
  } finally {
    closeCheckDomain(domain)
  }
}

/** One declaration as a published package gives it: on Agent's positions or on a point a loop declares. */
export async function judgeExtensionDeclaration(
  value: unknown,
): Promise<Judgment<LoopExtensionDeclaration<ExtensionPosition>>> {
  const copied = copyPlain(value)
  if (!copied.ok) return refused(copied.reason, copied.detail)
  const unfit = textRefusal(copied.value)
  if (unfit !== undefined) return refused(unfit.reason, unfit.detail)
  return judgeLoopExtension(ANYWHERE, copied.value)
}
