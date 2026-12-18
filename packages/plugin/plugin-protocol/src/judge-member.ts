import {
  misfit,
  misfitText,
  type FunctionShape,
  type Misfit,
  type Path,
  type Shape,
} from '@omne-harness/shape'
import type { Member } from './manifest.ts'
import type { Bound } from './ports.ts'
import type { Absent } from './side-state.ts'

type FieldKind = 'string' | 'number' | 'boolean' | 'function' | 'object' | 'array'

export type Arity = 'one' | 'list' | 'keyed-one' | 'keyed-list'

export type PointRules = Readonly<{
  arity: Arity
  binding: 'build' | 'run'
  item: Readonly<{
    kind: 'data' | 'pure' | 'effect'
    fields: Readonly<Record<string, FieldKind>>
    shape?: Shape
  }>
  keyShape?: Shape
  scopes?: 'all' | Readonly<{ only: 'deployment'; why: string; note: string }>
  caller?: Caller
}>

export type Caller = 'none' | Readonly<{ argument: number; field: string }>

export type Target =
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'point'; rules: PointRules; form: boolean }>
  | Readonly<{ kind: 'category'; takes: 'data' | 'directory' }>
  | Readonly<{ kind: 'category'; takes: 'none'; why: string }>

export type Way = 'data' | 'directory' | 'code'

/** Why a member is not put. The kind decides whether its plugin waits or fails; the words are for people. */
export type Reason =
  | Readonly<{ kind: 'absent'; absent: Absent }>
  | Readonly<{ kind: 'closed'; why: string; note: string }>
  | Readonly<{ kind: 'fixed' }>
  | Readonly<{ kind: 'wrong-way'; takes: Way; gives: Way }>
  | Readonly<{ kind: 'threw'; detail: string }>
  | Readonly<{ kind: 'refused'; detail: string }>
  | Readonly<{ kind: 'misfit'; misfit: Misfit }>

export type Judgment =
  | Readonly<{ kind: 'data' }>
  | Readonly<{ kind: 'held'; way: 'data' | 'directory' }>
  | Readonly<{ kind: 'code'; form: 'special' | 'generic' }>
  | Readonly<{ kind: 'not'; reason: Reason }>

export const wayOf = (member: Member): Way =>
  'module' in member ? 'code' : 'directory' in member ? 'directory' : 'data'

const not = (reason: Reason): Judgment => ({ kind: 'not', reason })
const wrong = (takes: Way, member: Member): Judgment =>
  not({ kind: 'wrong-way', takes, gives: wayOf(member) })

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const HOLDS: Readonly<Record<FieldKind, (value: unknown) => boolean>> = {
  string: value => typeof value === 'string',
  number: value => typeof value === 'number',
  boolean: value => typeof value === 'boolean',
  function: value => typeof value === 'function',
  object: isRecord,
  array: Array.isArray,
}

export function itemFault(rules: PointRules, item: unknown): string | null {
  if (!isRecord(item)) return 'the item is not an object'
  const fields = rules.item.fields
  const lacking = Object.keys(fields).find(name => !HOLDS[fields[name] as FieldKind](item[name]))
  return lacking === undefined ? null : `the item lacks ${lacking} (${fields[lacking]})`
}

function placeJudgment(rules: PointRules, member: Member): Judgment | null {
  const keyed = rules.arity === 'keyed-one' || rules.arity === 'keyed-list'
  const single = rules.arity === 'one' || rules.arity === 'keyed-one'
  if (!keyed && member.key !== '')
    return not({ kind: 'refused', detail: 'this point takes no key' })
  if (single && (member.id !== undefined || member.rank !== undefined))
    return not({
      kind: 'refused',
      detail:
        rules.arity === 'keyed-one'
          ? 'the point holds one item for a key, so a member writes no id and no rank'
          : 'the point holds one item, so a member writes no id and no rank',
    })
  return null
}

function shapeJudgment(rules: PointRules, data: unknown): Judgment {
  const found = rules.item.shape === undefined ? null : misfit(rules.item.shape, data)
  return found === null ? { kind: 'data' } : not({ kind: 'misfit', misfit: found })
}

function dataJudgment(rules: PointRules, member: Member, form: boolean): Judgment {
  const data = (member as { data?: unknown }).data
  const shaped = shapeJudgment(rules, data)
  if (shaped.kind === 'not' || form) return shaped
  const fault = itemFault(rules, data)
  return fault === null ? { kind: 'data' } : not({ kind: 'refused', detail: fault })
}

function keyJudgment(rules: PointRules, member: Member): Judgment | null {
  if (rules.keyShape === undefined) return null
  const found = misfit(rules.keyShape, (member as { key?: unknown }).key)
  return found === null ? null : not({ kind: 'misfit', misfit: { ...found, at: ['key'] } })
}

/** Whether one member can be put on a point, and how: the same table on both trees, read from the rules alone. */
export function judgeMember(target: Target, member: Member): Judgment {
  if (target.kind === 'absent')
    return not({ kind: 'absent', absent: { kind: 'point', name: member.point } })
  if (target.kind === 'category') {
    if (target.takes === 'none') return not({ kind: 'refused', detail: target.why })
    const { takes } = target
    return wayOf(member) === takes ? { kind: 'held', way: takes } : wrong(takes, member)
  }
  const { rules, form } = target
  if (rules.scopes !== undefined && rules.scopes !== 'all')
    return not({ kind: 'closed', why: rules.scopes.why, note: rules.scopes.note })
  if (rules.binding === 'build') return not({ kind: 'fixed' })
  const place = placeJudgment(rules, member)
  if (place !== null) return place
  if (rules.item.kind === 'data') {
    if (wayOf(member) !== 'data') return wrong('data', member)
    const key = keyJudgment(rules, member)
    return key ?? dataJudgment(rules, member, form)
  }
  if (form && wayOf(member) === 'data') return keyJudgment(rules, member) ?? { kind: 'data' }
  if (!('module' in member)) return wrong('code', member)
  return keyJudgment(rules, member) ?? { kind: 'code', form: form ? 'special' : 'generic' }
}

const SAID: Readonly<Record<Way, string>> = { data: 'data', directory: 'a directory', code: 'code' }

export function reasonText(reason: Reason): string {
  switch (reason.kind) {
    case 'absent':
      return `${reason.absent.name} is not a point now`
    case 'closed':
      return `the point is closed to plugins (${reason.why}): ${reason.note}`
    case 'fixed':
      return 'the point is fixed when the application is built'
    case 'wrong-way':
      return `the point takes ${SAID[reason.takes]}; this member gives ${SAID[reason.gives]}`
    case 'threw':
    case 'refused':
      return reason.detail
    case 'misfit':
      return misfitText(reason.misfit)
  }
}

/** The generic way for code: a function fills the one field the rules ask for when it is a function; an object is the item. The member's id and rank go over the fields of those names, and each field is checked for its kind. */
export function genericItem(
  rules: PointRules,
  given: unknown,
  spot: Readonly<{ id?: string; rank?: number }> = {},
): Readonly<{ item: object }> | Reason {
  const fields = Object.entries(rules.item.fields)
  const [only] = fields
  if (fields.length === 1 && only?.[1] === 'function' && typeof given === 'function')
    return { item: { [only[0]]: given } }
  if (!isRecord(given)) {
    const asked = fields.map(([name]) => name).join(', ')
    const detail = `what was given is not an item of the point, which asks for ${asked}`
    return { kind: 'refused', detail }
  }
  const named = rules.item.fields
  const item: Readonly<Record<string, unknown>> = {
    ...given,
    ...(spot.id !== undefined && 'id' in named && { id: spot.id }),
    ...(spot.rank !== undefined && 'rank' in named && { rank: spot.rank }),
  }
  const lacking = fields.find(([name, kind]) => !HOLDS[kind](item[name]))
  if (lacking === undefined) return { item }
  return { kind: 'refused', detail: `the item lacks ${lacking[0]} (${lacking[1]})` }
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === 'object' && value !== null && typeof Reflect.get(value, 'then') === 'function'

const PLAIN_PRIMITIVE = new Set(['boolean', 'string'])

function isPlainObject(value: object): boolean {
  const proto: unknown = Object.getPrototypeOf(value)
  return (
    (proto === Object.prototype || proto === null) &&
    Object.getOwnPropertySymbols(value).length === 0 &&
    Object.values(value).every(isPlainValue)
  )
}

function isPlainValue(value: unknown): boolean {
  if (value === null || PLAIN_PRIMITIVE.has(typeof value) || value instanceof Uint8Array)
    return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (Array.isArray(value)) return value.every(isPlainValue)
  return typeof value === 'object' && isPlainObject(value)
}

/** The item as the point calls it: each function gets, on the argument the caller names, the ports of that call. */
export function callerBound(
  item: object,
  caller: Caller | undefined,
  bind: (principal: unknown) => Bound,
): object {
  if (caller === undefined || caller === 'none') return item
  const { argument, field } = caller
  const wrap = (run: (...args: unknown[]) => unknown) =>
    function bound(this: unknown, ...args: unknown[]): unknown {
      const at = args[argument]
      if (!isRecord(at)) return run.apply(this, args)
      const opened = bind(at[field])
      if (!(field in at)) opened.close()
      const keepCaller = field in at && isPlainValue(at[field])
      const rest = keepCaller
        ? at
        : Object.fromEntries(Object.entries(at).filter(([name]) => name !== field))
      const given = args.map((each, index) =>
        index === argument ? { ...rest, ports: opened.ports } : each,
      )
      let result: unknown
      try {
        result = run.apply(this, given)
      } catch (error) {
        opened.close()
        throw error
      }
      if (!isThenable(result)) {
        opened.close()
        return result
      }
      return Promise.resolve(result).finally(() => opened.close())
    }
  return Object.fromEntries(
    Object.entries(item).map(([name, value]) => [
      name,
      typeof value === 'function' ? wrap(value as (...args: unknown[]) => unknown) : value,
    ]),
  )
}

export type GuestItem =
  | Readonly<{ ok: Readonly<Record<string, unknown>> }>
  | Readonly<{ failure: Misfit }>

// What code gives becomes an item: data is checked through, and each function is wrapped where it sits, so a call
// that throws, hangs or answers something else leaves a reason naming the place.
export function guestItem(
  rules: PointRules,
  returned: unknown,
  wrap: (at: Path, shape: FunctionShape, fn: (...args: never[]) => unknown) => unknown,
): GuestItem {
  const shape = rules.item.shape
  if (!isRecord(returned))
    return { failure: { at: [], given: typeof returned, allows: 'an object' } }
  if (shape === undefined) return { ok: returned }
  const found = misfit(shape, returned)
  if (found !== null) return { failure: found }
  if (shape.kind !== 'object') return { ok: returned }
  const made: Record<string, unknown> = { ...returned }
  for (const [name, field] of Object.entries(shape.fields)) {
    const here = made[name]
    if (field.shape.kind !== 'function' || typeof here !== 'function') continue
    made[name] = wrap([name], field.shape, here as (...args: never[]) => unknown)
  }
  return { ok: made }
}
