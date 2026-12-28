import {
  AWAITED,
  MODIFIERS,
  SCROLLS,
  type ActStep,
  type Called,
  type ElementRef,
  type Modifier,
  type Spot,
} from '@omne-harness/computer-contract'
import type { JsonValue } from '@omne-harness/json-text'
import type { CallFailure } from '@omne-harness/tool-contract/provider'
import { MOST_STEPS } from '@omne-harness/tool-definitions/authoring'

const text = { type: 'string' }
const spot = { type: ['string', 'array'] }
const WHERE = ['all', 'end'] as const
const FINISH = ['leave', 'enter', 'stay'] as const

export const STEP_SCHEMA = {
  type: 'object',
  required: ['do'],
  properties: {
    do: {
      type: 'string',
      enum: [
        'click',
        'fill',
        'press',
        'pick',
        'set',
        'select',
        'menu',
        'scroll',
        'action',
        'window',
        'hover',
        'drag',
        'wait',
      ],
    },
    on: spot,
    times: { type: 'integer', enum: [1, 2, 3] },
    seconds: { type: 'number' },
    until: { type: 'string', enum: AWAITED },
    via: { type: 'array', items: spot },
    held: { type: 'array', items: { type: 'string', enum: MODIFIERS } },
    text,
    where: { type: 'string', enum: WHERE },
    finish: { type: 'string', enum: FINISH },
    key: text,
    option: text,
    path: { type: 'array', items: text },
    by: { type: 'string', enum: [...SCROLLS, 'view'] },
    pages: { type: 'integer' },
    name: text,
    from: spot,
    to: { type: ['string', 'number', 'boolean', 'array'] },
  },
}

type Fields = ReadonlyMap<string, JsonValue>
type Read = (fields: Fields) => ActStep | string

const textIn = (fields: Fields, name: string): string | undefined => {
  const value = fields.get(name)
  return value?.kind === 'string' ? value.value : undefined
}
const numberIn = (value: JsonValue | undefined): number | undefined => {
  const read = value?.kind === 'number' ? Number(value.lexeme) : NaN
  return Number.isFinite(read) ? read : undefined
}
/** Two numbers, none below nothing: a place in a picture, or a size. */
function pairOf(value: JsonValue | undefined): readonly [number, number] | undefined {
  if (value?.kind !== 'array' || value.items.length !== 2) return undefined
  const [x, y] = value.items.map(numberIn)
  return x === undefined || y === undefined || x < 0 || y < 0 ? undefined : [x, y]
}
const REFERENCE = /^[a-z][\w-]*:[\w-]+$/u
/** As the lines about a window write it: a role, and then its name between quotes. */
const WITH_ROLE = /^(?:- )?([a-z][a-z ]*) "(.+)"$/su
/** The reference of an element, or else the words on it. */
function elementIn(fields: Fields, name: string): ElementRef | Called | undefined {
  const told = textIn(fields, name)?.trim()
  if (!told || REFERENCE.test(told)) return told || undefined
  const [, role = null, words = told] = WITH_ROLE.exec(told) ?? []
  return { called: words, role }
}
const spotIn = (fields: Fields, name: string): Spot | undefined =>
  elementIn(fields, name) ?? pairOf(fields.get(name))
/** One of a few words, the first where nothing is said; undefined for anything else. */
function oneOf<W extends string>(fields: Fields, name: string, words: readonly W[]) {
  return fields.has(name) ? words.find(word => word === textIn(fields, name)) : words[0]
}

const AS_ALSO_WRITTEN: Readonly<Record<string, Modifier>> = {
  command: 'cmd',
  meta: 'cmd',
  alt: 'option',
  ctrl: 'control',
}
const modifierOf = (word: string): Modifier | undefined =>
  AS_ALSO_WRITTEN[word.toLowerCase()] ?? MODIFIERS.find(known => known === word.toLowerCase())

function heldIn(fields: Fields): readonly Modifier[] | undefined {
  const value = fields.get('held')
  if (value === undefined) return []
  if (value.kind !== 'array') return undefined
  const held = value.items.map(item =>
    item.kind === 'string' ? modifierOf(item.value) : undefined,
  )
  return held.every(each => each !== undefined) ? [...new Set(held)] : undefined
}

const KEYS: Readonly<Record<string, string>> = {
  enter: 'return',
  esc: 'escape',
  backspace: 'delete',
  del: 'forward-delete',
  pageup: 'page-up',
  pgup: 'page-up',
  pagedown: 'page-down',
  pgdn: 'page-down',
  spacebar: 'space',
  plus: '+',
  minus: '-',
}
type Lasting = Readonly<{ seconds?: number }>
const LONGEST_HOLD = 10
const LONGEST_WAIT = 30
function lastingIn(fields: Fields): Lasting | undefined {
  if (!fields.has('seconds')) return {}
  const seconds = numberIn(fields.get('seconds'))
  return seconds !== undefined && seconds > 0 && seconds <= LONGEST_HOLD ? { seconds } : undefined
}
const LASTS = `seconds is how long it is kept down, up to ${String(LONGEST_HOLD)}`

function keyOf(word: string): string {
  const key = word.toLowerCase().replaceAll(/(?<=.)[_ ](?=.)/gu, '-')
  const arrow = /^(?:arrow-?)?(left|right|up|down)(?:-?arrow)?$/u.exec(key)
  return arrow?.[1] ?? KEYS[key] ?? key
}
/** `cmd+shift+s`: what comes last is the key, and all before it are held; `cmd++` is that sign. */
function pressOf(written: string, also: readonly Modifier[], lasts: Lasting): ActStep | string {
  const whole = written.trim()
  const named = whole === '+' || whole.endsWith('++') ? `${whole.slice(0, -1)}plus` : whole
  const words = named.split('+').map(word => word.trim())
  const key = keyOf(words.pop()!)
  const held = [...words.map(modifierOf), ...also]
  if (key === '' || !held.every(each => each !== undefined))
    return `press key is a key with what is held before it, such as cmd+s; what can be held: ${MODIFIERS.join(', ')}`
  return { do: 'press', key, held: [...new Set(held)], ...lasts }
}

const TAKES: Readonly<Record<ActStep['do'], readonly string[]>> = {
  click: ['on', 'times', 'held', 'seconds'],
  fill: ['on', 'text', 'where', 'finish'],
  press: ['key', 'held', 'seconds'],
  pick: ['on', 'option'],
  set: ['on', 'to'],
  select: ['on', 'text'],
  menu: ['path', 'on'],
  scroll: ['on', 'by', 'pages', 'held'],
  action: ['on', 'name'],
  window: ['to'],
  hover: ['on'],
  drag: ['from', 'to', 'via'],
  wait: ['until', 'text', 'seconds'],
}
const HELD = `held is a list of ${MODIFIERS.join(', ')}`
const NEEDS_ON = 'needs on: the reference of an element, or the words on it'
const NEEDS_SPOT = `${NEEDS_ON}, or [x, y] in the last picture of the window`
const MOST_PAGES = 20
const MOST_VIA = 200
const TIMES = [1, 2, 3] as const
const SWITCHED: Readonly<Record<string, 'on' | 'off'>> = {
  on: 'on',
  off: 'off',
  true: 'on',
  false: 'off',
}
function pagesIn(fields: Fields): number | undefined {
  const pages = fields.has('pages') ? numberIn(fields.get('pages')) : 1
  const isWhole = pages !== undefined && Number.isInteger(pages)
  return isWhole && pages >= 1 && pages <= MOST_PAGES ? pages : undefined
}
const READ: Readonly<Record<ActStep['do'], Read>> = {
  click(fields) {
    const on = spotIn(fields, 'on')
    if (!on) return `click ${NEEDS_SPOT}`
    const times = fields.has('times')
      ? TIMES.find(count => count === numberIn(fields.get('times')))
      : 1
    if (times === undefined) return 'click times is 1, 2 or 3'
    const held = heldIn(fields)
    if (held === undefined) return `click ${HELD}`
    const lasts = lastingIn(fields)
    return lasts === undefined ? `click ${LASTS}` : { do: 'click', on, times, held, ...lasts }
  },
  fill(fields) {
    const [on, written] = [spotIn(fields, 'on'), textIn(fields, 'text')]
    if (!on) return `fill ${NEEDS_SPOT}`
    if (written === undefined) return 'fill needs text'
    const [where, finish] = [oneOf(fields, 'where', WHERE), oneOf(fields, 'finish', FINISH)]
    if (where === undefined) return `fill where is one of ${WHERE.join(', ')}`
    if (finish === undefined) return `fill finish is one of ${FINISH.join(', ')}`
    return { do: 'fill', on, text: written, where, finish }
  },
  press(fields) {
    const [key, held] = [textIn(fields, 'key'), heldIn(fields)]
    if (held === undefined) return `press ${HELD}`
    const lasts = lastingIn(fields)
    if (lasts === undefined) return `press ${LASTS}`
    return key ? pressOf(key, held, lasts) : 'press needs key'
  },
  pick(fields) {
    const [on, option] = [elementIn(fields, 'on'), textIn(fields, 'option')]
    if (!on) return `pick ${NEEDS_ON}`
    return option ? { do: 'pick', on, option } : 'pick needs option, as the list shows it'
  },
  set(fields) {
    const [on, value] = [elementIn(fields, 'on'), fields.get('to')]
    if (!on) return `set ${NEEDS_ON}`
    const word = value?.kind === 'boolean' ? String(value.value) : (textIn(fields, 'to') ?? '')
    const to = numberIn(value) ?? SWITCHED[word]
    return to === undefined ? 'set needs to: a number, "on" or "off"' : { do: 'set', on, to }
  },
  select(fields) {
    const on = elementIn(fields, 'on')
    if (!on) return `select ${NEEDS_ON}`
    return { do: 'select', on, text: textIn(fields, 'text') || null }
  },
  menu(fields) {
    const value = fields.get('path')
    const path = value?.kind === 'array' ? value.items : []
    const names = path.map(item => (item.kind === 'string' ? item.value.trim() : ''))
    const on = spotIn(fields, 'on') || null
    if (fields.has('on') && on === null) return `menu on is the reference of an element, or [x, y]`
    if (names.length > (on === null ? 1 : 0) && names.every(name => name !== ''))
      return { do: 'menu', path: names, on }
    return on === null
      ? 'menu needs path: the names from the menu bar down, such as ["File", "Save"]; with on, those in the menu of that element'
      : 'menu needs path: the names in the menu that on opens, such as ["Rename"]'
  },
  scroll(fields) {
    const on = spotIn(fields, 'on') || null
    const isPlace = Array.isArray(on)
    const by = oneOf(
      fields,
      'by',
      on !== null && !isPlace ? ['view', ...SCROLLS] : [...SCROLLS],
    )
    const held = heldIn(fields)
    if (held === undefined) return `scroll ${HELD}`
    if (fields.has('on') && on === null)
      return `scroll on is the reference of an element, or [x, y]`
    if (by === undefined || (by === 'view' && (on === null || isPlace)))
      return `scroll by is one of ${SCROLLS.join(', ')}, or view with on`
    const pages = pagesIn(fields)
    if (pages === undefined) return `scroll pages is 1 to ${String(MOST_PAGES)}`
    return { do: 'scroll', on, by, pages, ...(held.length > 0 && { held }) }
  },
  action(fields) {
    const [on, name] = [elementIn(fields, 'on'), textIn(fields, 'name')]
    if (!on) return `action ${NEEDS_ON}`
    return name ? { do: 'action', on, name } : 'action needs name: what the element lists'
  },
  window(fields) {
    const to = textIn(fields, 'to') === 'minimized' ? 'minimized' : pairOf(fields.get('to'))
    return to === undefined
      ? 'window needs to: "minimized", or its size as [width, height]'
      : { do: 'window', to }
  },
  hover(fields) {
    const on = spotIn(fields, 'on')
    return on ? { do: 'hover', on } : `hover ${NEEDS_SPOT}`
  },
  drag(fields) {
    const [from, to] = [spotIn(fields, 'from'), spotIn(fields, 'to')]
    if (!from || !to) return 'drag needs from and to, each a reference or [x, y]'
    if (!fields.has('via')) return { do: 'drag', from, to }
    const value = fields.get('via')
    const via = value?.kind === 'array' ? value.items.map(pairOf) : []
    return via.length > 0 && via.length <= MOST_VIA && via.every(place => place !== undefined)
      ? { do: 'drag', from, to, via }
      : `drag via is a list of 1 to ${String(MOST_VIA)} places [x, y] on the way`
  },
  wait(fields) {
    const until = oneOf(fields, 'until', AWAITED)
    const text = textIn(fields, 'text') || null
    const seconds = fields.has('seconds') ? numberIn(fields.get('seconds')) : 10
    if (until === undefined) return `wait until is one of ${AWAITED.join(', ')}`
    if (seconds === undefined || seconds <= 0 || seconds > LONGEST_WAIT)
      return `wait seconds is at most ${String(LONGEST_WAIT)}`
    if (text === null && until !== 'still')
      return `wait until ${until} needs text: words that stand in the window; with no such words use until "still"`
    return { do: 'wait', until, text, seconds }
  },
}
const DOES = Object.keys(READ) as readonly ActStep['do'][]

const MEANT: Readonly<Record<string, string>> = {
  type: 'to write text use fill with on and text, for a key press with key',
  key: 'for a key use press with key',
  double_click: 'use click with times 2',
  triple_click: 'use click with times 3',
  long_press: 'use click with seconds',
  right_click: 'use menu with on and the path in the menu it brings up',
  move: 'use hover with on',
  sleep: 'use wait with until and text, or until "still"',
}

function stepOf(value: JsonValue): ActStep | string {
  if (value.kind !== 'object') return 'a step is an object'
  const fields = new Map(value.entries.map(entry => [entry.key, entry.value]))
  const does = DOES.find(each => each === textIn(fields, 'do'))
  if (does === undefined) {
    const meant = MEANT[textIn(fields, 'do') ?? '']
    return `do is one of ${DOES.join(', ')}${meant === undefined ? '' : `; ${meant}`}`
  }
  const stray = [...fields.keys()].find(name => name !== 'do' && !TAKES[does].includes(name))
  return stray === undefined
    ? READ[does](fields)
    : `${does} takes ${TAKES[does].join(', ')}, not ${stray}`
}

export const notSteps = (takes: string): CallFailure => ({
  kind: 'invalid',
  problems: [{ at: 'steps', got: null, takes }],
})

/** The steps of an act, or why they are none. */
export function stepsOf(value: JsonValue | undefined): readonly ActStep[] | string {
  if (value?.kind !== 'array' || value.items.length === 0 || value.items.length > MOST_STEPS)
    return `it is a list of 1 to ${String(MOST_STEPS)} steps`
  const steps: ActStep[] = []
  for (const [index, item] of value.items.entries()) {
    const step = stepOf(item)
    if (typeof step === 'string') return `step ${String(index + 1)}: ${step}`
    steps.push(step)
  }
  return steps
}
