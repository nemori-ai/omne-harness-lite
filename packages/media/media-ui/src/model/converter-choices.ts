import type { JsonValue } from '@omne-harness/json-text'
import { CONVERTER_KIND_FACT } from '@omne-harness/media-protocol'

/** A converter as the list of the category shows it, as far as naming one needs. */
export type ConverterRow = Readonly<{
  name: string
  enabled: boolean
  origin: 'customized' | 'official'
  summary: Readonly<{ facts: readonly Readonly<{ name: string; text: string }>[] }> | null
}>

export type KindChoice = Readonly<{
  kind: string
  /** The converter named for this kind; undefined: none is, so the official one is used. */
  chosen: string | undefined
  /** Whether the deployment brings one of this kind. */
  official: boolean
  /** Those of the tenant that convert this kind. */
  own: readonly Readonly<{ name: string; enabled: boolean }>[]
  /** Whether what is named cannot serve: gone, disabled, or of another kind. */
  broken: boolean
}>

const kindOf = (row: ConverterRow): string | undefined =>
  row.summary?.facts.find(fact => fact.name === CONVERTER_KIND_FACT)?.text

/** The names by kind a setting holds. */
export function namesIn(value: JsonValue | undefined): ReadonlyMap<string, string> {
  if (value?.kind !== 'object') return new Map()
  return new Map(
    value.entries.flatMap(({ key, value: name }) =>
      name.kind === 'string' ? [[key, name.value] as const] : [],
    ),
  )
}

/** One line for each kind of medium something converts or something is named for; `partial`: the list is not whole, so one missing from it is not known to be gone. */
export function choicesOf(
  rows: readonly ConverterRow[],
  names: ReadonlyMap<string, string>,
  partial: boolean,
): readonly KindChoice[] {
  const kinds = new Set([...rows.flatMap(row => kindOf(row) ?? []), ...names.keys()])
  return [...kinds].sort().map(kind => {
    const those = rows.filter(row => kindOf(row) === kind)
    const own = those.filter(row => row.origin === 'customized')
    const chosen = names.get(kind)
    return {
      kind,
      chosen,
      official: those.some(row => row.origin === 'official'),
      own: own.map(({ name, enabled }) => ({ name, enabled })),
      broken:
        chosen !== undefined &&
        !those.some(row => row.name === chosen && row.enabled) &&
        (!partial || rows.some(row => row.name === chosen)),
    }
  })
}

/** The value of the setting with one kind named anew; undefined goes back to the official one. */
export function withName(
  names: ReadonlyMap<string, string>,
  kind: string,
  name: string | undefined,
): JsonValue {
  const next = new Map(names)
  if (name === undefined) next.delete(kind)
  else next.set(kind, name)
  return {
    kind: 'object',
    entries: [...next].map(([key, text]) => ({ key, value: { kind: 'string', value: text } })),
  }
}
