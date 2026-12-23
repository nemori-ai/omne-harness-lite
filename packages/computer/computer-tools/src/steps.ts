import { MODIFIERS, type ActStep, type Modifier } from '@omne-harness/computer-contract'
import type { JsonValue } from '@omne-harness/json-text'
import { MOST_STEPS } from '@omne-harness/tool-definitions/authoring'

const text = { type: 'string' }
const WHERE = ['all', 'end'] as const
const FINISH = ['leave', 'enter', 'stay'] as const

export const STEP_SCHEMA = {
  type: 'object',
  required: ['do'],
  properties: {
    do: { type: 'string', enum: ['click', 'fill', 'press'] },
    on: text,
    times: { type: 'integer', enum: [1, 2] },
    held: { type: 'array', items: { type: 'string', enum: MODIFIERS } },
    text,
    where: { type: 'string', enum: WHERE },
    finish: { type: 'string', enum: FINISH },
    key: text,
  },
}

type Fields = ReadonlyMap<string, JsonValue>
type Read = (fields: Fields) => ActStep | string

const textIn = (fields: Fields, name: string): string | undefined => {
  const value = fields.get(name)
  return value?.kind === 'string' ? value.value : undefined
}
/** One of a few words, the first where nothing is said; undefined for anything else. */
function oneOf<W extends string>(fields: Fields, name: string, words: readonly [W, ...W[]]) {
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
  pagedown: 'page-down',
  arrowleft: 'left',
  arrowright: 'right',
  arrowup: 'up',
  arrowdown: 'down',
}
/** `cmd+shift+s`: what comes last is the key, and all before it are held. */
function pressOf(written: string, also: readonly Modifier[]): ActStep | string {
  const words = written.split('+').map(word => word.trim())
  const key = words.pop()!.toLowerCase()
  const held = [...words.map(modifierOf), ...also]
  if (key === '' || !held.every(each => each !== undefined))
    return `press key is a key with what is held before it, such as cmd+s; what can be held: ${MODIFIERS.join(', ')}`
  return { do: 'press', key: KEYS[key] ?? key, held: [...new Set(held)] }
}

const TAKES: Readonly<Record<ActStep['do'], readonly string[]>> = {
  click: ['on', 'times', 'held'],
  fill: ['on', 'text', 'where', 'finish'],
  press: ['key', 'held'],
}
const HELD = `held is a list of ${MODIFIERS.join(', ')}`
const NEEDS_ON = 'needs on: the reference of an element'
const READ: Readonly<Record<ActStep['do'], Read>> = {
  click(fields) {
    const on = textIn(fields, 'on')
    if (!on) return `click ${NEEDS_ON}`
    const count = fields.get('times')
    const times = count === undefined ? '1' : count.kind === 'number' ? count.lexeme : ''
    if (times !== '1' && times !== '2') return 'click times is 1 or 2'
    const held = heldIn(fields)
    if (held === undefined) return `click ${HELD}`
    return { do: 'click', on, times: times === '1' ? 1 : 2, held }
  },
  fill(fields) {
    const [on, written] = [textIn(fields, 'on'), textIn(fields, 'text')]
    if (!on) return `fill ${NEEDS_ON}`
    if (written === undefined) return 'fill needs text'
    const [where, finish] = [oneOf(fields, 'where', WHERE), oneOf(fields, 'finish', FINISH)]
    if (where === undefined) return `fill where is one of ${WHERE.join(', ')}`
    if (finish === undefined) return `fill finish is one of ${FINISH.join(', ')}`
    return { do: 'fill', on, text: written, where, finish }
  },
  press(fields) {
    const [key, held] = [textIn(fields, 'key'), heldIn(fields)]
    if (held === undefined) return `press ${HELD}`
    return key ? pressOf(key, held) : 'press needs key'
  },
}
const DOES = Object.keys(READ) as readonly ActStep['do'][]

function stepOf(value: JsonValue): ActStep | string {
  if (value.kind !== 'object') return 'a step is an object'
  const fields = new Map(value.entries.map(entry => [entry.key, entry.value]))
  const does = DOES.find(each => each === textIn(fields, 'do'))
  if (does === undefined) return `do is one of ${DOES.join(', ')}`
  const stray = [...fields.keys()].find(name => name !== 'do' && !TAKES[does].includes(name))
  return stray === undefined
    ? READ[does](fields)
    : `${does} takes ${TAKES[does].join(', ')}, not ${stray}`
}

export const notSteps = (subject: string, why: string) =>
  `rejected reason=invalidInput ${subject}: ${why}`

/** The steps of an act, or why they are none. */
export function stepsOf(value: JsonValue | undefined): readonly ActStep[] | string {
  if (value?.kind !== 'array' || value.items.length === 0 || value.items.length > MOST_STEPS)
    return `steps is a list of 1 to ${String(MOST_STEPS)} steps`
  const steps: ActStep[] = []
  for (const [index, item] of value.items.entries()) {
    const step = stepOf(item)
    if (typeof step === 'string') return `step ${String(index + 1)}: ${step}`
    steps.push(step)
  }
  return steps
}
