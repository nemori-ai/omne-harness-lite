import { isRecord, listOf, textOf, type Plain } from './plain.ts'
import type { Chip, Pointed, Refusal, Words } from './words.ts'

export function spanOf(
  value: Plain | undefined,
): Readonly<{ from: number; to: number }> | undefined {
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
  if (!source || !identity || !shown || name === undefined || kind === undefined) return undefined
  const lines = spanOf(value['lines'])
  const place = textOf(value['place'])
  const quote = quoteOf(value['quote'])
  return {
    source,
    identity,
    version: textOf(value['version']) ?? null,
    shown,
    kind,
    icon: textOf(value['icon']) ?? '',
    name,
    within: textOf(value['within']) ?? null,
    ...(lines === undefined ? {} : { lines }),
    ...(place === undefined ? {} : { place }),
    ...(quote === undefined ? {} : { quote }),
    ...(value['isTooLong'] === true ? { isTooLong: true } : {}),
  }
}

function refusalOf(value: Plain | undefined): Pick<Chip, 'refusal'> {
  if (!isRecord(value)) return {}
  const [text, movedTo] = [textOf(value['text']), textOf(value['movedTo'])]
  if (text === undefined) return {}
  const refusal: Refusal = {
    text,
    ...(movedTo === undefined ? {} : { movedTo }),
    ...(value['isDoubt'] === true ? { isDoubt: true } : {}),
  }
  return { refusal }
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
    return [{ ...at, pointed, ...refusalOf(isRecord(each) ? each['refusal'] : undefined) }]
  })
  return { text, chips: held }
}
