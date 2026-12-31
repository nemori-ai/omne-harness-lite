import { isEmbeddingPurpose } from './embedding-call.ts'
import {
  GENERATION_MEDIA,
  GENERATION_OUTPUTS,
  GENERATION_SOURCES,
  generationInputOf,
  isGenerationParameterName,
  type ContextLimits,
  type GenerationParameterDeclaration,
  type GenerationRule,
  type GenerationValueRule,
  type ModelProfileDefinition,
  type TokenLimit,
} from './profile.ts'

const POSITIVE = /^[1-9][0-9]*$/
const COUNT = /^(0|[1-9][0-9]*)$/
const PERCENT = /^(100|[1-9][0-9]?)$/

function exceedsUpstream(limit: Pick<TokenLimit, 'provided' | 'upstream'>): boolean {
  return limit.upstream.some(
    entry =>
      entry.limit.kind === 'finite' &&
      POSITIVE.test(entry.limit.amount) &&
      BigInt(limit.provided) > BigInt(entry.limit.amount),
  )
}

function tokenProblems(context: ContextLimits): string[] {
  const { window, input, output } = context
  const named = [
    ['context.window', window],
    ['context.input', input],
    ['context.output', output],
  ] as const
  const problems: string[] = []
  for (const [field, limit] of named) {
    if (limit === null) continue
    if (!POSITIVE.test(limit.provided) || exceedsUpstream(limit)) problems.push(field)
    else if (POSITIVE.test(window.provided) && BigInt(limit.provided) > BigInt(window.provided))
      problems.push(field)
  }
  if (!PERCENT.test(context.compactionTriggerPercent))
    problems.push('context.compactionTriggerPercent')
  return problems
}

function decisionsProblems(definition: ModelProfileDefinition<'decisions'>): readonly string[] {
  const { maxQuestions } = definition
  return maxQuestions === null || POSITIVE.test(maxQuestions) ? [] : ['maxQuestions']
}

const VIAS: ReadonlySet<unknown> = new Set(['link', 'direct'])

function liveProblems(definition: ModelProfileDefinition<'live'>): readonly string[] {
  const { maxSessionSeconds, limits, media, counting } = definition
  const problems =
    maxSessionSeconds === null || POSITIVE.test(maxSessionSeconds) ? [] : ['maxSessionSeconds']
  const ways: readonly unknown[] = Array.isArray(media) ? media : []
  if (ways.length === 0 || new Set(ways).size !== ways.length || !ways.every(way => VIAS.has(way)))
    problems.push('media')
  if (!COUNT.test(counting.perMessage)) problems.push('counting.perMessage')
  for (const [name, limit] of Object.entries(limits))
    if (!POSITIVE.test(limit)) problems.push(`limits.${name}`)
  return problems
}

const INTEGER = /^(0|-?[1-9][0-9]*)$/

function ruleProblem(rule: GenerationValueRule): boolean {
  switch (rule.kind) {
    case 'text':
      return [rule.maxLength, rule.minLength, rule.otherMaxLength].some(
        each => each !== undefined && !POSITIVE.test(each),
      )
    case 'pairs':
      return !POSITIVE.test(rule.maxLength)
    case 'decimal':
      return !(Number(rule.min) < Number(rule.max))
    case 'integer':
      return (
        !INTEGER.test(rule.min) || !INTEGER.test(rule.max) || BigInt(rule.min) > BigInt(rule.max)
      )
    case 'choice':
      return rule.values.length === 0 || new Set(rule.values).size !== rule.values.length
    case 'switch':
      return false
    case 'media':
      return (
        !POSITIVE.test(rule.max) || !POSITIVE.test(rule.maxBytes) || rule.mediaTypes.length === 0
      )
  }
}

function declarationProblem({ name, value }: GenerationParameterDeclaration): boolean {
  if (!isGenerationParameterName(name)) return true
  const media = GENERATION_MEDIA[name]
  if (value.kind !== 'media') return media !== undefined
  return media !== value.modality || (GENERATION_SOURCES.includes(name) && value.max !== '1')
}

function relationProblem(
  rule: GenerationRule,
  parameters: readonly GenerationParameterDeclaration[],
): boolean {
  const valueOf = (name: string) => parameters.find(each => each.name === name)?.value
  const takes = (name: string, value: string) => {
    const declared = valueOf(name)
    return declared?.kind === 'choice' && declared.values.includes(value)
  }
  switch (rule.kind) {
    case 'apart':
      return (
        [...rule.one, ...rule.other].some(name => valueOf(name) === undefined) ||
        rule.one.some(name => rule.other.includes(name))
      )
    case 'needs':
      return valueOf(rule.given) === undefined || valueOf(rule.also) === undefined
    case 'some':
      return rule.of.some(name => valueOf(name) === undefined)
    case 'when':
      return !takes(rule.given, rule.is) || rule.among.some(value => !takes(rule.limits, value))
  }
}

function generationProblems(definition: ModelProfileDefinition<'generation'>): readonly string[] {
  const problems: string[] = []
  const expected = generationInputOf(definition.parameters)
  const input: readonly string[] = definition.input
  if (input.length !== expected.length || expected.some((each, at) => input[at] !== each))
    problems.push('input')
  const output: readonly string[] = definition.output
  if (output.length !== 1 || !GENERATION_OUTPUTS.some(each => each === output[0]))
    problems.push('output')
  if (!POSITIVE.test(definition.maxProducts)) problems.push('maxProducts')
  if (definition.inlineBytes !== undefined && !POSITIVE.test(definition.inlineBytes))
    problems.push('inlineBytes')
  if (definition.deadlineMs !== undefined && !POSITIVE.test(definition.deadlineMs))
    problems.push('deadlineMs')
  const seen = new Set<string>()
  for (const [index, declared] of definition.parameters.entries()) {
    if (seen.has(declared.name) || ruleProblem(declared.value) || declarationProblem(declared))
      problems.push(`parameters.${String(index)}`)
    seen.add(declared.name)
  }
  for (const [index, rule] of (definition.rules ?? []).entries())
    if (relationProblem(rule, definition.parameters)) problems.push(`rules.${String(index)}`)
  return problems
}

const PLAIN_NAME = /\S/u

function limitProblems(limits: Readonly<Record<string, string>>): string[] {
  return Object.entries(limits).flatMap(([name, limit]) => (POSITIVE.test(limit) ? [] : [name]))
}

function embeddingDefinitionProblems(
  definition: ModelProfileDefinition<'embedding'>,
): readonly string[] {
  const { dimensions, purposes, forms, space, maxItems, maxItemTokens } = definition
  const problems = limitProblems({ maxItems, maxItemTokens })
  const once = (values: readonly string[]) => new Set(values).size === values.length
  if (!dimensions.every(each => POSITIVE.test(each)) || !once(dimensions))
    problems.push('dimensions')
  if (!purposes.every(isEmbeddingPurpose) || !once(purposes)) problems.push('purposes')
  if (!once(forms)) problems.push('forms')
  if (!PLAIN_NAME.test(space)) problems.push('space')
  return problems
}

/** The fields of a profile that break the profile rules; empty when it may be adopted. */
export function profileProblems(definition: ModelProfileDefinition): readonly string[] {
  switch (definition.kind) {
    case 'llm':
      return llmProblems(definition)
    case 'decisions':
      return decisionsProblems(definition)
    case 'live':
      return liveProblems(definition)
    case 'generation':
      return generationProblems(definition)
    case 'embedding':
      return embeddingDefinitionProblems(definition)
    case 'rerank': {
      const { maxDocuments, maxDocumentTokens } = definition
      return limitProblems({ maxDocuments, maxDocumentTokens })
    }
    default: {
      const _exhaustive: never = definition
      return _exhaustive
    }
  }
}

function llmProblems(definition: ModelProfileDefinition<'llm'>): readonly string[] {
  const problems = tokenProblems(definition.context)
  const input: readonly string[] = definition.input
  if (!input.includes('text')) problems.push('input')
  const metrics = new Set(definition.limits.map(limit => limit.metric))
  const required = [
    ...(input.includes('image') ? (['image-bytes'] as const) : []),
    ...(input.includes('voice') ? (['voice-bytes', 'voice-duration-ms'] as const) : []),
    ...((definition.fileTypes?.length ?? 0) > 0 ? (['file-bytes'] as const) : []),
  ]
  for (const metric of required) if (!metrics.has(metric)) problems.push(`limits.${metric}`)
  return problems
}
