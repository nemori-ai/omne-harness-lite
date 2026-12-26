import { clipMiddle, estimateTokens } from './folded-text.ts'

/** What one statement points at: a line for each that has room for one, the names of others, and how many are only counted. */
export type Pointing = Readonly<{
  lines: readonly string[]
  named: readonly string[]
  unnamed: number
  onScreen?: string
}>

export const POINTING_TOKENS = Object.freeze({ least: 64, most: 400 })
const TAKES = Object.freeze({ line: 7, name: 2, rest: 12 })
const LINE_HEAD = 1_000
const LINE_TAIL = 400

const PART = /(?:"(?:[^"\\]|\\.)*"|[^，])+/gu
const NAME = /"(?:[^"\\]|\\.)*"/gu
const FIRST_NAME = /^"(?:[^"\\]|\\.)*"/u
const nameIn = (line: string): string | null => FIRST_NAME.exec(line)?.[0] ?? null
const LINE = /^e(\d+) (points at|on screen:) (.*)$/u
const REST = /^(\d+)(?: more)?(?:: (.*))?$/u

/** A source tells first what its thing is known by: the first two parts of its line are that. */
const known = (line: string): string =>
  clipMiddle(
    (line.match(PART) ?? [line]).slice(0, 2).join('，').replace(/。$/u, ''),
    LINE_HEAD,
    LINE_TAIL,
  )

export function pointingAt(lines: readonly string[], onScreen: string | null): Pointing | null {
  if (lines.length === 0 && onScreen === null) return null
  return {
    lines: lines.map(known),
    named: [],
    unnamed: 0,
    ...(onScreen !== null && { onScreen: known(onScreen) }),
  }
}

const sizeOf = (text: string, beside: number): number => estimateTokens(text) + beside

function firstOf(texts: readonly string[], beside: number, tokens: number) {
  let left = tokens
  const end = texts.findIndex(text => (left -= sizeOf(text, beside)) < 0)
  return end < 0
    ? { taken: texts, left }
    : { taken: texts.slice(0, end), left: left + sizeOf(texts[end]!, beside) }
}

/** As much of it as so many tokens hold, without what is on the screen. Where not every line fits, half is for names: each is told by its line, its name, or in the count. */
export function shrunk({ lines, named, unnamed }: Pointing, tokens: number): Pointing {
  const all = firstOf(lines, TAKES.line, tokens)
  const isWhole = named.length + unnamed === 0 && all.taken.length === lines.length
  if (isWhole) return { lines, named, unnamed }
  const { taken, left } = firstOf(lines, TAKES.line, tokens / 2)
  const others = [...lines.slice(taken.length).map(nameIn), ...named]
  const end = others.indexOf(null)
  const names = (end < 0 ? others : others.slice(0, end)).filter(name => name !== null)
  const { taken: kept } = firstOf(names, TAKES.name, left + tokens / 2 - TAKES.rest)
  return { lines: taken, named: kept, unnamed: unnamed + others.length - kept.length }
}

export function withoutScreen({ lines, named, unnamed }: Pointing): Pointing | null {
  return lines.length + named.length + unnamed === 0 ? null : { lines, named, unnamed }
}

export function pointingLines(ordinal: number, pointing: Pointing | undefined): readonly string[] {
  if (pointing === undefined) return []
  const { lines, named, unnamed, onScreen } = pointing
  const rest = named.length + unnamed
  return [
    ...lines.map(line => `e${ordinal} points at ${line}`),
    ...(rest === 0
      ? []
      : [
          `e${ordinal} points at ${rest}${lines.length === 0 ? '' : ' more'}${named.length === 0 ? '' : `: ${named.join(', ')}`}`,
        ]),
    ...(onScreen === undefined ? [] : [`e${ordinal} on screen: ${onScreen}`]),
  ]
}

const NOTHING: Pointing = Object.freeze({ lines: [], named: [], unnamed: 0 })

export function readPointing(
  line: string,
  before: (ordinal: number) => Pointing | undefined,
): Readonly<{ ordinal: number; pointing: Pointing }> | null {
  const [, at, how, text = ''] = LINE.exec(line) ?? []
  if (at === undefined) return null
  const ordinal = Number(at)
  const pointing = before(ordinal) ?? NOTHING
  if (how !== 'points at') return { ordinal, pointing: { ...pointing, onScreen: text } }
  const [, count, names = ''] = REST.exec(text) ?? []
  if (count === undefined)
    return { ordinal, pointing: { ...pointing, lines: [...pointing.lines, text] } }
  const named = names.match(NAME) ?? []
  return { ordinal, pointing: { ...pointing, named, unnamed: Number(count) - named.length } }
}
