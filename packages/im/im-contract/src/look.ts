/** What one place of an action takes or gives, as the service says it: words from outside. */
export type FieldType = 'text' | 'number' | 'flag' | 'other'
export type ServiceField = Readonly<{
  field: string
  says: string
  type: FieldType
  needed: boolean
}>
export type ServiceAction = Readonly<{
  action: string
  says: string
  takes: readonly ServiceField[]
  /** What comes back; null: the service does not say. */
  gives: readonly Pick<ServiceField, 'field' | 'says'>[] | null
  /** What all of this was written as: another one, and the person has not seen what it gives. */
  seen: string
}>
/** One service the person linked. `away`: what it can do cannot be told now. */
export type Service = Readonly<{
  tool: string
  name: string
  reach: 'ready' | 'away'
  actions: readonly ServiceAction[]
}>
export type ServiceAnswer =
  | Readonly<{ kind: 'answered'; text: string }>
  /** `changed`: it is no more what the person saw. `denied`: they let nobody use it. */
  | Readonly<{ kind: 'away' | 'changed' | 'denied' | 'failed' }>

export type Plain = string | number | boolean
export type PlainJson =
  | Plain
  | null
  | readonly PlainJson[]
  | { readonly [field: string]: PlainJson }

/** One action of one service that whoever is answered may have looked up. What is in `fixed` the person wrote, and the program puts it in; only what is in `asks` is filled in for each question. */
export type Look = Readonly<{
  name: string
  /** One for what it does: another action, or another word in `fixed`, is another look, and nothing that was allowed of this one goes over to it. */
  id: string
  tool: string
  action: string
  seen: string
  fixed: Readonly<Record<string, PlainJson>>
  asks: readonly ServiceField[]
}>

export const LOOKS = 8
export const LOOK_NAME_CHARS = 40
const GIVEN_CHARS = 200

export type FieldProblem = Readonly<{ field: string; got: string | null; takes: string }>
export type Filled =
  | Readonly<{ kind: 'filled'; args: Readonly<Record<string, PlainJson>> }>
  | Readonly<{ kind: 'unfilled'; problems: readonly FieldProblem[] }>

const TAKES: Readonly<Record<FieldType, (value: Plain) => boolean>> = {
  text: value => typeof value === 'string' && value.trim() !== '' && value.length <= GIVEN_CHARS,
  number: value => typeof value === 'number' && Number.isFinite(value),
  flag: value => typeof value === 'boolean',
  other: () => false,
}
const SAID: Readonly<Record<FieldType, string>> = {
  text: `words, at most ${String(GIVEN_CHARS)} characters`,
  number: 'a number',
  flag: 'true or false',
  other: 'nothing',
}
const own = (of: object, field: string): boolean => Object.hasOwn(of, field)

/** What the service is asked: what the person wrote as they wrote it, and what was left open as it was filled in. Anything else that is given is refused, never dropped. */
export function filled(
  { fixed, asks }: Pick<Look, 'fixed' | 'asks'>,
  given: Readonly<Record<string, Plain>>,
): Filled {
  const open = asks.filter(({ field }) => !own(fixed, field))
  const problems: FieldProblem[] = Object.keys(given)
    .filter(field => !open.some(each => each.field === field))
    .map(field => ({ field, got: String(given[field]), takes: 'nothing: it is not open here' }))
  const args = new Map<string, PlainJson>(Object.entries(fixed))
  for (const { field, type, says, needed } of open) {
    const takes = says === '' ? SAID[type] : `${SAID[type]}: ${says}`
    if (!own(given, field)) {
      if (needed) problems.push({ field, got: null, takes })
      continue
    }
    const value = given[field]!
    if (TAKES[type](value)) args.set(field, value)
    else problems.push({ field, got: String(value), takes })
  }
  return problems.length > 0
    ? { kind: 'unfilled', problems }
    : { kind: 'filled', args: Object.fromEntries(args) }
}

/** Whether an action can be opened so: everything it needs is written or left open, nothing is both, and only what is plain is left open. */
export function canOpen(
  { takes }: Pick<ServiceAction, 'takes'>,
  { fixed, asks }: Readonly<{ fixed: Look['fixed']; asks: readonly string[] }>,
): boolean {
  const known = new Map(takes.map(each => [each.field, each]))
  const isOpen = (field: string): boolean => {
    const type = known.get(field)?.type
    return type !== undefined && type !== 'other' && !own(fixed, field)
  }
  return (
    Object.keys(fixed).every(field => known.has(field)) &&
    new Set(asks).size === asks.length &&
    asks.every(isOpen) &&
    takes.every(({ field, needed }) => !needed || own(fixed, field) || asks.includes(field))
  )
}
