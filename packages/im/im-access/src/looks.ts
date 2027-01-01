import { createHash } from 'node:crypto'
import type { AnswerOf } from '@omne-harness/access-cordis-contract'
import {
  canOpen,
  LOOK_NAME_CHARS,
  lookKey,
  LOOKS,
  type Brief,
  type ImRead,
  type Look,
  type PlainJson,
  type Service,
} from '@omne-harness/im-contract'
import type { ImLookView, imProtocol } from '@omne-harness/im-protocol'
import type { ImFace } from './ports.ts'

type Operations = (typeof imProtocol)['operations']
export type LookAsked = Omit<ImLookView, 'target'>
type Refused = NonNullable<
  Extract<AnswerOf<Operations['write-brief']>, { outcome: 'conflict' }>['body']['look']
>
export type LooksRead =
  | Readonly<{ kind: 'looks'; looks: readonly Look[] }>
  | Readonly<{ kind: 'refused'; look: Refused }>
  | Readonly<{ kind: 'unavailable' }>

export const lookView =
  (brief: Brief) =>
  (look: Look): ImLookView => ({
    name: look.name,
    tool: look.tool,
    action: look.action,
    seen: look.seen,
    fixed: Object.entries(look.fixed).map(([field, value]) => ({
      field,
      value: JSON.stringify(value),
    })),
    asks: look.asks.map(({ field }) => field),
    target: lookKey(brief, look),
  })

function writtenIn(fixed: LookAsked['fixed']): Look['fixed'] | null {
  try {
    const entries = fixed.map(
      ({ field, value }) => [field, JSON.parse(value) as PlainJson] as const,
    )
    return new Set(fixed.map(({ field }) => field)).size === fixed.length
      ? Object.fromEntries(entries)
      : null
  } catch {
    return null
  }
}
/** One for all that decides what is asked, and for nothing else: a look that only got another name is still the one that was allowed. */
const idOf = ({ tool, action, seen, fixed, asks }: LookAsked): string => {
  const sorted = fixed.map(({ field, value }) => [field, value]).toSorted()
  const whole = JSON.stringify([tool, action, seen, sorted, asks.toSorted()])
  return createHash('sha256').update(whole).digest('hex').slice(0, 24)
}

/** What the person opened, held against what the services say of themselves now. One that stands as it was needs no service: it may be away while the rest of the note is written. */
export async function looksOf(
  asked: readonly LookAsked[],
  before: readonly Look[],
  services: () => Promise<ImRead<readonly Service[]>>,
): Promise<LooksRead> {
  const names = new Set<string>()
  const looks: Look[] = []
  let there: readonly Service[] | null = null
  for (const each of asked) {
    const name = each.name.trim()
    const refused = (why: Refused['why']): LooksRead => ({ kind: 'refused', look: { name, why } })
    if (looks.length >= LOOKS) return refused('too-many')
    if (name === '' || [...name].length > LOOK_NAME_CHARS || names.has(name))
      return refused('no-name')
    names.add(name)
    const id = idOf(each)
    const held = before.find(look => look.id === id)
    if (held !== undefined) {
      looks.push({ ...held, name })
      continue
    }
    if (there === null) {
      const read = await services()
      if (read.kind !== 'read') return { kind: 'unavailable' }
      there = read.value
    }
    const { tool, action, seen, asks } = each
    const meant = there
      .find(service => service.tool === tool)
      ?.actions.find(one => one.action === action)
    if (meant === undefined) return refused('no-service')
    if (meant.seen !== seen) return refused('changed')
    const fixed = writtenIn(each.fixed)
    if (fixed === null || !canOpen(meant, { fixed, asks })) return refused('not-whole')
    const open = meant.takes.filter(({ field }) => asks.includes(field))
    looks.push({ name, id, tool, action, seen, fixed, asks: open })
  }
  return { kind: 'looks', looks }
}

export async function readsServices({
  tenant,
  im,
}: Readonly<{ tenant: string; im: Pick<ImFace, 'briefs'> }>): Promise<
  AnswerOf<Operations['read-services']>
> {
  const read = await im.briefs.services(tenant).catch(() => null)
  return read?.kind === 'read'
    ? { outcome: 'succeeded', body: { services: read.value } }
    : { outcome: 'basis-unavailable' }
}
