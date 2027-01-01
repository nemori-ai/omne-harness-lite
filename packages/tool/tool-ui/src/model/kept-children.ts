import type { ToolCallChild } from '@omne-harness/tool-protocol'

/** One call a program made, as a row shows it: read from the table while it is kept, and from the result of the call after. */
export type ShownChild = Pick<ToolCallChild, 'ordinal' | 'tool' | 'command' | 'state'> &
  Readonly<{
    /** Null: the words of the call came out of the program, and the history does not keep them. */
    preview: string | null
    media?: readonly ShownMedium[]
  }>
type ShownMedium = Readonly<{ kind: string; ref: Readonly<{ digest: string }> }>

/** The calls a result keeps, and how many more there were. */
export type KeptChildren = Readonly<{ items: readonly ShownChild[]; more: number }>

/** The id of the block Tool keeps them in (TL-103). */
const CALL_CHILDREN_BLOCK = 'omne.call-children'

type Fields = Readonly<Record<string, unknown>>
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null

const STATES: ReadonlySet<unknown> = new Set<ToolCallChild['state']>([
  'background',
  'completed',
  'failed',
  'denied',
  'stopped',
  'unknown',
])

const isMedium = (value: unknown): value is ShownMedium =>
  isFields(value) &&
  typeof value['kind'] === 'string' &&
  isFields(value['ref']) &&
  typeof value['ref']['digest'] === 'string'

function shownOf(call: unknown): ShownChild[] {
  if (!isFields(call)) return []
  const { ordinal, tool, command, preview, state, media } = call
  if (typeof ordinal !== 'number' || typeof tool !== 'string') return []
  return [
    {
      ordinal,
      tool,
      command: typeof command === 'string' ? command : null,
      preview: typeof preview === 'string' ? preview : null,
      state: STATES.has(state) ? (state as ToolCallChild['state']) : 'unknown',
      ...(Array.isArray(media) ? { media: media.filter(isMedium) } : {}),
    },
  ]
}

const NONE: KeptChildren = { items: [], more: 0 }

/** What the texts of a result keep of the calls it made; none for a result that keeps none, or none that reads. */
export function keptChildrenIn(
  texts: readonly Readonly<{ block: string; text: string }>[],
): KeptChildren {
  const text = texts.find(({ block }) => block === CALL_CHILDREN_BLOCK)?.text
  if (text === undefined) return NONE
  try {
    const kept: unknown = JSON.parse(text)
    if (!isFields(kept) || !Array.isArray(kept['calls'])) return NONE
    const { more } = kept
    return {
      items: kept['calls'].flatMap(shownOf),
      more: typeof more === 'number' && more > 0 ? more : 0,
    }
  } catch {
    return NONE
  }
}
