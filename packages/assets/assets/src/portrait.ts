import type { CapabilityId } from './identity.ts'

export type FootprintMoment = 'every-round' | 'discovery' | 'read' | 'use' | 'error' | 'named'

const MOMENTS: readonly string[] = ['every-round', 'discovery', 'read', 'use', 'error', 'named']

export type ReferenceState =
  | Readonly<{ kind: 'held' }>
  | Readonly<{ kind: 'disabled' }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'not-in-effect'; says: string }>
  | Readonly<{ kind: 'unknown' }>

export type PortraitInline =
  | Readonly<{ kind: 'text'; text: string }>
  | Readonly<{ kind: 'code'; text: string }>
  | Readonly<{ kind: 'caution'; text: string }>
  | Readonly<{ kind: 'asset'; category: string; name: string; state: ReferenceState }>
  | Readonly<{ kind: 'setting'; item: string; text: string }>

export type PortraitText = Readonly<{ name: string; text: string }>

/** A text as read in: `bytes` is the UTF-8 size of the original, `shown` of what is kept. */
export type MeasuredText = Readonly<{ name: string; text: string; bytes: number; shown: number }>

export type PortraitRowOf<T> = Readonly<{
  cells: readonly (readonly PortraitInline[])[]
  detail: readonly PortraitBlockOf<T>[]
}>

export type PortraitBlockOf<T> =
  | Readonly<{
      kind: 'facts'
      facts: readonly Readonly<{ name: string; value: readonly PortraitInline[] }>[]
    }>
  | Readonly<{ kind: 'rows'; columns: readonly string[]; rows: readonly PortraitRowOf<T>[] }>
  | Readonly<{ kind: 'share'; parts: readonly Readonly<{ name: string; bytes: number }>[] }>
  | Readonly<{
      kind: 'bars'
      bars: readonly Readonly<{ label: readonly PortraitInline[]; bytes: number }>[]
    }>
  | Readonly<{ kind: 'document'; text: T }>
  | Readonly<{ kind: 'tree'; entries: readonly Readonly<{ path: string; bytes: number }>[] }>
  | Readonly<{ kind: 'footprint'; moment: FootprintMoment; what: string; texts: readonly T[] }>
  | Readonly<{ kind: 'code'; text: T }>
  | Readonly<{ kind: 'note'; text: string }>
  | Readonly<{ kind: 'gap'; says: string }>

export type PortraitSectionOf<T> = Readonly<{
  id: string
  title: string
  blocks: readonly PortraitBlockOf<T>[]
}>

export type AssetPortraitOf<T> = Readonly<{
  lead: Readonly<{ caption: string; text: T }> | null
  standing: readonly PortraitInline[]
  sections: readonly PortraitSectionOf<T>[]
}>

export type PortraitDraft = AssetPortraitOf<PortraitText>
export type AssetPortrait = AssetPortraitOf<MeasuredText>
export type PortraitBlock = PortraitBlockOf<MeasuredText>

export type PortraitAnswer =
  | Readonly<{ kind: 'drawn'; portrait: PortraitDraft }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What a category owner tells of one held asset of the tenant asking. The assets do not know how it is worked out. */
export type CategoryPortrait = Readonly<{
  of(input: Readonly<{ tenant: string; capability: CapabilityId }>): Promise<PortraitAnswer>
}>

export const PORTRAIT_LIMITS = Object.freeze({
  text: 262_144,
  total: 2_097_152,
  label: 1_000,
  sections: 16,
  blocks: 32,
  rows: 256,
  columns: 8,
  detail: 8,
  facts: 64,
  parts: 16,
  bars: 128,
  entries: 512,
  texts: 16,
  inlines: 64,
})

const L = PORTRAIT_LIMITS

class Malformed extends Error {}

type Fields = Readonly<Record<string, unknown>>

function fields(value: unknown): Fields {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Malformed()
  return value as Fields
}

function list(value: unknown, limit: number): readonly unknown[] {
  if (!Array.isArray(value)) throw new Malformed()
  return value.slice(0, limit)
}

function label(value: unknown): string {
  if (typeof value !== 'string') throw new Malformed()
  return [...value].slice(0, L.label).join('')
}

function size(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw new Malformed()
  return value
}

const encoder = new TextEncoder()

const utf8Size = (code: number): number =>
  code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4

function within(text: string, bytes: number, room: number): string {
  if (bytes <= room) return text
  let used = 0
  let end = 0
  for (const point of text) {
    const size = utf8Size(point.codePointAt(0) ?? 0)
    if (used + size > room) break
    used += size
    end += point.length
  }
  return text.slice(0, end)
}

function state(value: unknown): ReferenceState {
  const given = fields(value)
  switch (given['kind']) {
    case 'held':
    case 'disabled':
    case 'absent':
    case 'unknown':
      return { kind: given['kind'] }
    case 'not-in-effect':
      return { kind: 'not-in-effect', says: label(given['says']) }
    default:
      throw new Malformed()
  }
}

function inline(value: unknown): PortraitInline {
  const given = fields(value)
  switch (given['kind']) {
    case 'text':
    case 'code':
    case 'caution':
      return { kind: given['kind'], text: label(given['text']) }
    case 'asset':
      return {
        kind: 'asset',
        category: label(given['category']),
        name: label(given['name']),
        state: state(given['state']),
      }
    case 'setting':
      return { kind: 'setting', item: label(given['item']), text: label(given['text']) }
    default:
      throw new Malformed()
  }
}

const inlines = (value: unknown) => list(value, L.inlines).map(inline)

function reader() {
  let left = L.total
  const text = (value: unknown): MeasuredText => {
    const given = fields(value)
    const name = label(given['name'])
    const whole = given['text']
    if (typeof whole !== 'string') throw new Malformed()
    const bytes = encoder.encode(whole).length
    const kept = within(whole, bytes, Math.min(L.text, left))
    const shown = kept === whole ? bytes : encoder.encode(kept).length
    left -= shown
    return { name, text: kept, bytes, shown }
  }

  const row = (value: unknown, opens: boolean): PortraitRowOf<MeasuredText> => {
    const given = fields(value)
    const cells = list(given['cells'], L.columns).map(inlines)
    const detail = list(given['detail'], L.detail)
    return { cells, detail: opens ? detail.map(item => block(item, false)) : [] }
  }

  const block = (value: unknown, opens: boolean): PortraitBlock => {
    const given = fields(value)
    switch (given['kind']) {
      case 'facts':
        return {
          kind: 'facts',
          facts: list(given['facts'], L.facts).map(fact => {
            const one = fields(fact)
            return { name: label(one['name']), value: inlines(one['value']) }
          }),
        }
      case 'rows':
        return {
          kind: 'rows',
          columns: list(given['columns'], L.columns).map(label),
          rows: list(given['rows'], L.rows).map(item => row(item, opens)),
        }
      case 'share':
        return {
          kind: 'share',
          parts: list(given['parts'], L.parts).map(part => {
            const one = fields(part)
            return { name: label(one['name']), bytes: size(one['bytes']) }
          }),
        }
      case 'bars':
        return {
          kind: 'bars',
          bars: list(given['bars'], L.bars).map(bar => {
            const one = fields(bar)
            return { label: inlines(one['label']), bytes: size(one['bytes']) }
          }),
        }
      case 'document':
      case 'code':
        return { kind: given['kind'], text: text(given['text']) }
      case 'tree':
        return {
          kind: 'tree',
          entries: list(given['entries'], L.entries).map(entry => {
            const one = fields(entry)
            return { path: label(one['path']), bytes: size(one['bytes']) }
          }),
        }
      case 'footprint': {
        const moment = given['moment']
        if (typeof moment !== 'string' || !MOMENTS.includes(moment)) throw new Malformed()
        return {
          kind: 'footprint',
          moment: moment as FootprintMoment,
          what: label(given['what']),
          texts: list(given['texts'], L.texts).map(text),
        }
      }
      case 'note':
        return { kind: 'note', text: label(given['text']) }
      case 'gap':
        return { kind: 'gap', says: label(given['says']) }
      default:
        throw new Malformed()
    }
  }

  return { text, block }
}

/** What a category's portrait drew, bounded and measured; `undefined` when its shape is wrong anywhere. */
export function readPortrait(value: unknown): AssetPortrait | undefined {
  try {
    const given = fields(value)
    const { text, block } = reader()
    const leadOf = (value: unknown) => {
      const one = fields(value)
      return { caption: label(one['caption']), text: text(one['text']) }
    }
    const lead = given['lead'] === null ? null : leadOf(given['lead'])
    const standing = inlines(given['standing'])
    const sections = list(given['sections'], L.sections).map(section => {
      const one = fields(section)
      return {
        id: label(one['id']),
        title: label(one['title']),
        blocks: list(one['blocks'], L.blocks).map(item => block(item, true)),
      }
    })
    return { lead, standing, sections }
  } catch (error) {
    if (error instanceof Malformed) return undefined
    throw error
  }
}
