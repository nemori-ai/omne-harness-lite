import {
  GENERATION_MEDIA,
  GENERATION_OUTPUTS,
  generationInputOf,
  type ContextLimits,
  type GenerationParameterDeclaration,
  type GenerationValueRule,
  type ModelProfileDefinition,
  type TokenLimit,
} from './profile.ts'

const POSITIVE = /^[1-9][0-9]*$/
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
  const { maxSessionSeconds, limits, media } = definition
  const problems =
    maxSessionSeconds === null || POSITIVE.test(maxSessionSeconds) ? [] : ['maxSessionSeconds']
  const ways: readonly unknown[] = Array.isArray(media) ? media : []
  if (ways.length === 0 || new Set(ways).size !== ways.length || !ways.every(way => VIAS.has(way)))
    problems.push('media')
  for (const [name, limit] of Object.entries(limits))
    if (!POSITIVE.test(limit)) problems.push(`limits.${name}`)
  return problems
}

const INTEGER = /^(0|-?[1-9][0-9]*)$/

function ruleProblem(rule: GenerationValueRule): boolean {
  switch (rule.kind) {
    case 'text':
      return !POSITIVE.test(rule.maxLength)
    case 'integer':
      return (
        !INTEGER.test(rule.min) || !INTEGER.test(rule.max) || BigInt(rule.min) > BigInt(rule.max)
      )
    case 'choice':
      return rule.values.length === 0 || new Set(rule.values).size !== rule.values.length
    case 'switch':
      return false
    case 'media':
      return !POSITIVE.test(rule.max) || !POSITIVE.test(rule.maxBytes)
  }
}

function declarationProblem({ name, value }: GenerationParameterDeclaration): boolean {
  const media = GENERATION_MEDIA[name]
  return value.kind === 'media' ? media !== value.modality : media !== undefined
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
  if (definition.deadlineMs !== undefined && !POSITIVE.test(definition.deadlineMs))
    problems.push('deadlineMs')
  const seen = new Set<string>()
  for (const [index, declared] of definition.parameters.entries()) {
    if (seen.has(declared.name) || ruleProblem(declared.value) || declarationProblem(declared))
      problems.push(`parameters.${String(index)}`)
    seen.add(declared.name)
  }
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
