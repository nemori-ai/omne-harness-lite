import { isRecord, listOf, textOf, type Plain } from './plain.ts'
import type { Chip, Pointed, PointedKind, Words } from './words.ts'

const KINDS: Readonly<Record<PointedKind, true>> = {
  file: true,
  directory: true,
  workspace: true,
  passage: true,
  change: true,
}
const isKind = (value: string | undefined): value is PointedKind =>
  value !== undefined && Object.hasOwn(KINDS, value)

function spanOf(value: Plain | undefined): Readonly<{ from: number; to: number }> | undefined {
  if (!isRecord(value)) return undefined
  const { from, to } = value
  return Number.isSafeInteger(from) && Number.isSafeInteger(to) && 0 <= Number(from) && from! <= to!
    ? { from: Number(from), to: Number(to) }
    : undefined
}

function quoteOf(value: Plain | undefined): Pointed['quote'] {
  const text = isRecord(value) ? textOf(value['text']) : undefined
  return text === undefined || !isRecord(value)
    ? undefined
    : { text, drafted: value['drafted'] === true }
}

/** Something pointed at as it was written down by this program; undefined when it cannot be read as that. */
export function pointedOf(value: Plain | undefined): Pointed | undefined {
  if (!isRecord(value)) return undefined
  const [source, identity, shown, name, kind] = ['source', 'identity', 'shown', 'name', 'kind'].map(
    field => textOf(value[field]),
  )
  if (!source || !identity || !shown || name === undefined || !isKind(kind)) return undefined
  const lines = spanOf(value['lines'])
  const place = textOf(value['place'])
  const quote = quoteOf(value['quote'])
  return {
    source,
    identity,
    version: textOf(value['version']) ?? null,
    shown,
    kind,
    name,
    within: textOf(value['within']) ?? null,
    ...(lines === undefined ? {} : { lines }),
    ...(place === undefined ? {} : { place }),
    ...(quote === undefined ? {} : { quote }),
  }
}

/** The words with what of the things in them can be read and still stands where it says; the rest are plain words. */
export function readWords(text: string, chips: Plain | undefined): Words {
  let after = 0
  const held = listOf(chips).flatMap((each): readonly Chip[] => {
    const at = spanOf(each)
    const pointed = isRecord(each) ? pointedOf(each['pointed']) : undefined
    if (at === undefined || pointed === undefined || at.from < after) return []
    if (text.slice(at.from, at.to) !== pointed.shown) return []
    after = at.to
    return [{ ...at, pointed }]
  })
  return { text, chips: held }
}
