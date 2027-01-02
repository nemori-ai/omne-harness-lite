import type { ImLookView, ImServiceView } from '@omne-harness/im-protocol'

export type Action = ImServiceView['actions'][number]
export type ActionField = Action['takes'][number]
export type LookWritten = Omit<ImLookView, 'target'>
/** What the person decides of one place of an action: they write it, leave it open for each question, or leave it out. */
export type Placed = Readonly<{ how: 'fixed' | 'asks' | 'none'; text: string }>
export type Picks = Readonly<Record<string, Placed>>

export const LOOKS = 8
const NAME_CHARS = 40
/** One in which nothing is let open by itself: whatever a colleague may change, the person said so. */
export const startOf = ({ takes }: Action): Picks =>
  Object.fromEntries(
    takes.map(({ field, needed }) => [field, { how: needed ? 'fixed' : 'none', text: '' }]),
  )
export const waysOf = ({ type, needed }: ActionField): readonly Placed['how'][] => [
  'fixed',
  ...(type === 'other' ? [] : (['asks'] as const)),
  ...(needed ? [] : (['none'] as const)),
]

/** What was typed, as the service is to get it; null: it is not of that kind. */
export function valueOf(
  { type }: Readonly<{ type: ActionField['type'] }>,
  text: string,
): string | null {
  const said = text.trim()
  if (said === '') return null
  if (type === 'text') return JSON.stringify(said)
  if (type === 'flag') return said === 'true' || said === 'false' ? said : null
  if (type === 'number') return Number.isFinite(Number(said)) ? JSON.stringify(Number(said)) : null
  try {
    return JSON.stringify(JSON.parse(said))
  } catch {
    return null
  }
}

export type Drafted = Readonly<{ tool: string; action: Action; name: string; picks: Picks }>
/** The first thing that keeps it from being opened; null: nothing does. */
export function missingIn({ action, name, picks }: Drafted, names: readonly string[]) {
  const called = name.trim()
  if (called === '') return { kind: 'unnamed' } as const
  if ([...called].length > NAME_CHARS) return { kind: 'long-name' } as const
  if (names.includes(called)) return { kind: 'same-name' } as const
  const wrong = action.takes.find(each => {
    const pick = picks[each.field]
    return pick?.how === 'fixed' && valueOf(each, pick.text) === null
  })
  return wrong === undefined ? null : ({ kind: 'unfilled', field: wrong } as const)
}
export type Missing = NonNullable<ReturnType<typeof missingIn>>

export function lookOf({
  tool,
  action: { action, seen, takes },
  name,
  picks,
}: Drafted): LookWritten {
  const chosen = (how: Placed['how']) => takes.filter(({ field }) => picks[field]?.how === how)
  return {
    name: name.trim(),
    tool,
    action,
    seen,
    fixed: chosen('fixed').map(each => ({
      field: each.field,
      value: valueOf(each, picks[each.field]!.text)!,
    })),
    asks: chosen('asks').map(({ field }) => field),
  }
}

export type Standing = 'stands' | 'away' | 'changed' | 'gone'
/** Whether it is still what the person saw when they opened it. */
export function standingOf(
  { tool, action, seen }: LookWritten,
  services: readonly ImServiceView[] | null,
): Standing {
  const service = services?.find(each => each.tool === tool)
  if (services === null || service?.reach === 'away') return 'away'
  const now = service?.actions.find(each => each.action === action)
  if (now === undefined) return 'gone'
  return now.seen === seen ? 'stands' : 'changed'
}
