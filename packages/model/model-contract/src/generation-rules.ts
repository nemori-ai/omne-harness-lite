import { judgeGenerationMedia, type GenerationParameter } from './generation-call.ts'
import {
  isGenerationParameterName,
  type GenerationParameterDeclaration,
  type GenerationParameterName,
  type GenerationProfile,
  type GenerationRule,
  type GenerationValueRule,
} from './profile.ts'

type RuleOf<K extends GenerationValueRule['kind']> = Extract<GenerationValueRule, { kind: K }>
export type GenerationProfileTerms = Pick<
  GenerationProfile,
  'parameters' | 'rules' | 'maxProducts' | 'inlineBytes'
>

/** One way a set of parameters is not what the model takes: where, a closed reason, and a sentence for whoever wrote it. */
export type GenerationProblem = Readonly<{
  parameter: string
  reason:
    | 'unknown-parameter'
    | 'not-taken'
    | 'missing'
    | 'value'
    | 'over-max-products'
    | 'too-many'
    | 'modality'
    | 'media-type'
    | 'too-large'
    | 'relation'
  text: string
  given: string | null
  takes: string
}>

const MIB = 1_048_576
const ASCII = /\p{ASCII}/gu
const LISTED = 40
const MEDIA_WORDS = { image: 'picture', video: 'video', voice: 'recording' } as const

const sizeOf = (bytes: string): string => {
  const size = Number(bytes)
  if (size % MIB === 0) return `${String(size / MIB)} MiB`
  return size % 1_000_000 === 0 ? `${String(size / 1_000_000)} MB` : `${bytes} bytes`
}

const either = (items: readonly string[]): string =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} or ${String(items.at(-1))}`

function mediaTaken({ modality, max, maxBytes, mediaTypes }: RuleOf<'media'>): string {
  const word = MEDIA_WORDS[modality]
  const count = max === '1' ? `one ${word}` : `up to ${max} ${word}s`
  return modality === 'image'
    ? `${count}, any type`
    : `${count}, ${either(mediaTypes)}, at most ${sizeOf(maxBytes)}${max === '1' ? '' : ' each'}`
}

function textTaken({ minLength, maxLength, otherMaxLength }: RuleOf<'text'>): string {
  const from = minLength === undefined ? 'up to' : `${minLength} to`
  return otherMaxLength === undefined
    ? `text, ${from} ${maxLength} characters`
    : `text, ${from} ${maxLength} ASCII characters or ${otherMaxLength} others, a mixed text in proportion`
}

export function inlineTaken(bytes: string): string {
  return `the media travel inside the request, ${sizeOf(bytes)} in all; a picture counts after it is made to fit, at most 2000 px a side`
}

/** What a parameter takes, said in words: the one sentence a card and a refusal both show. */
export function generationTaken(value: GenerationValueRule): string {
  switch (value.kind) {
    case 'text':
      return textTaken(value)
    case 'integer':
      return `a whole number from ${value.min} to ${value.max}`
    case 'decimal':
      return `a number from ${value.min} to ${value.max}`
    case 'pairs':
      return `text, one pair a line as term = translation, each side up to ${value.maxLength} characters`
    case 'choice':
      return value.values.length > LISTED
        ? `one of ${String(value.values.length)} values`
        : `one of ${value.values.join(', ')}`
    case 'switch':
      return 'true or false'
    case 'media':
      return mediaTaken(value)
  }
}

/** What a rule between parameters says, in words. */
export function generationRuleText(rule: GenerationRule): string {
  switch (rule.kind) {
    case 'apart':
      return `${either(rule.one)} cannot be given together with ${either(rule.other)}`
    case 'needs':
      return `${rule.given} needs ${rule.also} beside it`
    case 'some':
      return `at least one of ${rule.of.join(', ')} is given`
    case 'when':
      return `${rule.given} ${rule.is} takes ${rule.limits} ${either(rule.among)} only`
  }
}

function broken(
  rule: GenerationRule,
  given: Readonly<Record<string, unknown>>,
): GenerationParameterName | null {
  const has = (name: GenerationParameterName) => Object.hasOwn(given, name)
  switch (rule.kind) {
    case 'apart':
      return rule.one.some(has) ? (rule.other.find(has) ?? null) : null
    case 'needs':
      return has(rule.given) && !has(rule.also) ? rule.also : null
    case 'some':
      return rule.of.some(has) ? null : (rule.of[0] ?? null)
    case 'when':
      return has(rule.limits) &&
        String(given[rule.given]) === rule.is &&
        !rule.among.includes(String(given[rule.limits]))
        ? rule.limits
        : null
  }
}

function textValue(rule: RuleOf<'text'>, given: unknown): string | null {
  if (typeof given !== 'string' || given.length === 0) return null
  const [most, least] = [Number(rule.maxLength), Number(rule.minLength ?? '1')]
  if (given.length < least || given.length > most) return null
  if (rule.otherMaxLength === undefined) return given
  const others = given.replaceAll(ASCII, '').length
  return (given.length - others) / most + others / Number(rule.otherMaxLength) <= 1 ? given : null
}

const NUMBER = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/u
function decimalValue(rule: RuleOf<'decimal'>, given: unknown): string | null {
  const text = typeof given === 'number' ? String(given) : given
  if (typeof text !== 'string' || !NUMBER.test(text)) return null
  const value = Number(Number(text).toFixed(6))
  return value >= Number(rule.min) && value <= Number(rule.max) ? String(value) : null
}

export function generationPairs(text: string): readonly (readonly [string, string])[] | null {
  const pairs: (readonly [string, string])[] = []
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    const at = line.indexOf('=')
    const pair = [line.slice(0, at).trim(), line.slice(at + 1).trim()] as const
    if (at < 0 || pair.includes('')) return null
    pairs.push(pair)
  }
  return pairs.length === 0 ? null : pairs
}

function pairsValue(rule: RuleOf<'pairs'>, given: unknown): string | null {
  if (typeof given !== 'string') return null
  const pairs = generationPairs(given)
  const short = (side: string) => side.length <= Number(rule.maxLength)
  return pairs?.every(pair => pair.every(short)) === true ? given : null
}

function integerValue(rule: RuleOf<'integer'>, given: unknown): string | null {
  const text = typeof given === 'number' && Number.isSafeInteger(given) ? String(given) : given
  if (typeof text !== 'string' || !/^(0|-?[1-9][0-9]*)$/u.test(text)) return null
  const value = BigInt(text)
  return value >= BigInt(rule.min) && value <= BigInt(rule.max) ? text : null
}

function plainValue(
  rule: Exclude<GenerationValueRule, { kind: 'media' }>,
  given: unknown,
): string | boolean | null {
  switch (rule.kind) {
    case 'text':
      return textValue(rule, given)
    case 'integer':
      return integerValue(rule, given)
    case 'decimal':
      return decimalValue(rule, given)
    case 'pairs':
      return pairsValue(rule, given)
    case 'choice': {
      const asked = typeof given === 'number' ? String(given) : given
      return typeof asked === 'string' && rule.values.includes(asked) ? asked : null
    }
    case 'switch':
      return typeof given === 'boolean' ? given : null
  }
}

type Judged =
  | Readonly<{ ok: GenerationParameter['value'] }>
  | Readonly<{ reason: GenerationProblem['reason'] }>

/** A picture is converted to what the upstream takes; a sound and a video are sent as they are, so they are held to it here. */
function mediaValue(rule: RuleOf<'media'>, given: unknown): Judged {
  const media = judgeGenerationMedia(rule, given)
  if (!('ok' in media)) return { reason: media.failure }
  if (rule.modality === 'image') return media
  if (media.ok.some(({ mediaType }) => !rule.mediaTypes.includes(mediaType)))
    return { reason: 'media-type' }
  return media.ok.some(({ bytes }) => BigInt(bytes) > BigInt(rule.maxBytes))
    ? { reason: 'too-large' }
    : media
}

function judgedValue(
  terms: GenerationProfileTerms,
  declared: GenerationParameterDeclaration,
  given: unknown,
): Judged {
  if (declared.value.kind === 'media') return mediaValue(declared.value, given)
  const value = plainValue(declared.value, given ?? null)
  if (value === null) return { reason: 'value' }
  return declared.name === 'count' && BigInt(String(value)) > BigInt(terms.maxProducts)
    ? { reason: 'over-max-products' }
    : { ok: value }
}

const SHOWN = 60

function shown(given: unknown): string {
  if (typeof given === 'string')
    return given.length > SHOWN
      ? `text of ${String(given.length)} characters`
      : JSON.stringify(given)
  if (Array.isArray(given)) return `a list of ${String(given.length)}`
  if (typeof given === 'object' && given !== null)
    return 'mediaType' in given ? `one ${String(given.mediaType)}` : 'an object'
  return String(given)
}

function problem(
  parameter: string,
  reason: GenerationProblem['reason'],
  takes: string,
  text = takes,
  given: string | null = null,
): GenerationProblem {
  return { parameter, reason, text, given, takes }
}

const missing = (name: string, taken: string): GenerationProblem =>
  problem(name, 'missing', `it is required: ${taken}`, `${name} is required: ${taken}`)

const BY_REFERENCE = ', by its content reference; Files open gives one for a file'

function wrongValue(
  terms: GenerationProfileTerms,
  { name, value }: GenerationParameterDeclaration,
  reason: GenerationProblem['reason'],
  given: unknown,
): GenerationProblem {
  const taken =
    reason === 'over-max-products'
      ? `at most ${terms.maxProducts} products`
      : `${generationTaken(value)}${value.kind === 'media' && reason === 'value' ? BY_REFERENCE : ''}`
  const said = shown(given)
  const text = `${name} was given ${said}; it takes ${taken}`
  return problem(name, reason, `it takes ${taken}`, text, said)
}

function undeclared(terms: GenerationProfileTerms, name: string): GenerationProblem {
  const takes = terms.parameters.map(each => each.name).join(', ')
  return isGenerationParameterName(name)
    ? problem(name, 'not-taken', `this model has no ${name}; it takes ${takes}`)
    : problem(
        name,
        'unknown-parameter',
        `${name} is no parameter of any model; this one takes ${takes}`,
      )
}

/** The sounds and films of a call past what the request holds; how much a picture weighs is not known before it is converted. */
function tooHeavy(
  { parameters: declared, inlineBytes }: GenerationProfileTerms,
  given: readonly GenerationParameter[],
): GenerationProblem | null {
  if (inlineBytes === undefined) return null
  const sent = given.flatMap(({ name, value }) => {
    const rule = declared.find(each => each.name === name)?.value
    if (typeof value !== 'object' || rule?.kind !== 'media' || rule.modality === 'image') return []
    return [{ name, bytes: value.reduce((sum, { bytes }) => sum + BigInt(bytes), 0n) }]
  })
  const total = sent.reduce((sum, { bytes }) => sum + bytes, 0n)
  const [first] = sent
  return first === undefined || total <= BigInt(inlineBytes)
    ? null
    : problem(first.name, 'too-large', `${inlineTaken(inlineBytes)}; these make ${total} bytes`)
}

/** The parameters a call gives, held to what the model declares: every one that is not as declared is named, all at once. */
export function judgeGeneration(
  terms: GenerationProfileTerms,
  given: Readonly<Record<string, unknown>>,
):
  | Readonly<{ ok: readonly GenerationParameter[] }>
  | Readonly<{ problems: readonly [GenerationProblem, ...GenerationProblem[]] }> {
  const parameters: GenerationParameter[] = []
  const problems: GenerationProblem[] = []
  for (const name of Object.keys(given).sort()) {
    const declared = terms.parameters.find(each => each.name === name)
    if (declared === undefined) {
      problems.push(undeclared(terms, name))
      continue
    }
    const judged = judgedValue(terms, declared, given[name])
    if ('ok' in judged) parameters.push({ name: declared.name, value: judged.ok })
    else problems.push(wrongValue(terms, declared, judged.reason, given[name]))
  }
  for (const { name, required, value } of terms.parameters)
    if (required && !Object.hasOwn(given, name))
      problems.push(missing(name, generationTaken(value)))
  const heavy = tooHeavy(terms, parameters)
  if (heavy !== null) problems.push(heavy)
  for (const rule of terms.rules ?? []) {
    const at = broken(rule, given)
    if (at !== null) problems.push(problem(at, 'relation', generationRuleText(rule)))
  }
  const [first, ...rest] = problems
  return first === undefined ? { ok: parameters } : { problems: [first, ...rest] }
}
