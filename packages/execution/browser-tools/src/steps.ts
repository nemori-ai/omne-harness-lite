import type {
  ActReport,
  BrowserStep,
  BrowserTarget,
  FillValue,
  ScrollDirection,
} from '@omne-harness/browser-contract'
import type { JsonValue } from '@omne-harness/json-text'
import { readSecretReference, startsAsSecretReference } from '@omne-harness/tool-contract'
import { MOST_STEPS } from '@omne-harness/tool-definitions/authoring'

/** Whether an act did every one of its steps: it stops at the first that does not happen. */
export const everyStepDone = (report: ActReport, steps: number): boolean =>
  report.outcomes.length === steps && report.outcomes.every(outcome => outcome.kind === 'done')

const STEP_DOES = ['click', 'hover', 'fill', 'select', 'press', 'wait', 'scroll'] as const
const SCROLL_DIRECTIONS: readonly ScrollDirection[] = ['up', 'down', 'top', 'bottom']
const isScrollDirection = (value: string | undefined): value is ScrollDirection =>
  (SCROLL_DIRECTIONS as readonly (string | undefined)[]).includes(value)
function stringOf(fields: ReadonlyMap<string, JsonValue>, name: string): string | undefined {
  const value = fields.get(name)
  return value?.kind === 'string' && value.value.length > 0 ? value.value : undefined
}
const PIXEL = /^(0|[1-9][0-9]{0,5})$/u
const pixelOf = (value: JsonValue | undefined) =>
  value?.kind === 'number' && PIXEL.test(value.lexeme) ? Number(value.lexeme) : undefined
function targetOf(value: JsonValue | undefined): BrowserTarget | undefined {
  if (value?.kind !== 'object') return undefined
  const fields = new Map(value.entries.map(entry => [entry.key, entry.value]))
  const ref = stringOf(fields, 'ref')
  if (ref !== undefined) return { by: 'ref', ref }
  const x = pixelOf(fields.get('x'))
  const y = pixelOf(fields.get('y'))
  if (x !== undefined && y !== undefined) return { by: 'point', x, y }
  const role = stringOf(fields, 'role')
  const name = stringOf(fields, 'name')
  return role === undefined || name === undefined ? undefined : { by: 'name', role, name }
}
type StepDo = (typeof STEP_DOES)[number]
type StepFields = ReadonlyMap<string, JsonValue>
function textOf(fields: StepFields, name: string): string | undefined {
  const value = fields.get(name)
  return value?.kind === 'string' ? value.value : undefined
}
const onTarget =
  (
    does: 'click' | 'hover' | 'fill' | 'select',
    then: (on: BrowserTarget, fields: StepFields) => BrowserStep | string,
  ) =>
  (fields: StepFields): BrowserStep | string => {
    const on = targetOf(fields.get('on'))
    return on === undefined ? `${does} needs on: {ref}, {role,name} or {x,y}` : then(on, fields)
  }
const STEP_OF: Readonly<Record<StepDo, (fields: StepFields) => BrowserStep | string>> = {
  press: fields => {
    const key = stringOf(fields, 'key')
    return key === undefined ? 'press needs key' : { do: 'press', key }
  },
  wait: fields => {
    const text = stringOf(fields, 'text')
    return text === undefined ? 'wait needs text' : { do: 'wait', text }
  },
  click: onTarget('click', on => ({ do: 'click', on })),
  hover: onTarget('hover', on => ({ do: 'hover', on })),
  scroll: fields => {
    const rawDir = stringOf(fields, 'direction')
    if (rawDir !== undefined && !isScrollDirection(rawDir))
      return `scroll direction is one of ${SCROLL_DIRECTIONS.join(', ')}`
    const on = fields.has('on') ? targetOf(fields.get('on')) : undefined
    if (fields.has('on') && on === undefined) return 'scroll on needs {ref} or {role,name}'
    if (rawDir === undefined && on === undefined) return 'scroll needs direction or on'
    return {
      do: 'scroll',
      ...(rawDir === undefined ? {} : { direction: rawDir }),
      ...(on === undefined ? {} : { on }),
    }
  },
  select: onTarget('select', (on, fields) => {
    const option = textOf(fields, 'option')
    return option === undefined ? 'select needs option' : { do: 'select', on, option }
  }),
  fill: onTarget('fill', (on, fields) => {
    const text = textOf(fields, 'text')
    if (text === undefined) return 'fill needs text'
    const value = fillValueOf(text)
    return typeof value === 'string' ? value : { do: 'fill', on, value }
  }),
}
const isStepDo = (does: string | undefined): does is StepDo =>
  (STEP_DOES as readonly (string | undefined)[]).includes(does)
function stepOf(value: JsonValue): BrowserStep | string {
  if (value.kind !== 'object') return 'a step is an object'
  const fields = new Map(value.entries.map(entry => [entry.key, entry.value]))
  const does = stringOf(fields, 'do')
  return isStepDo(does) ? STEP_OF[does](fields) : `do is one of ${STEP_DOES.join(', ')}`
}
/** Text that reads as a secret reference is one; text that only starts like one is refused rather than typed. */
function fillValueOf(text: string): FillValue | string {
  if (readSecretReference(text) !== undefined) return { kind: 'secret', reference: text }
  return startsAsSecretReference(text)
    ? 'fill text starts like a secret reference but is not one; copy the reference whole'
    : { kind: 'text', text }
}
/** The steps of an act, or why they are not steps; at most twenty in one act. */
export function stepsOf(value: JsonValue | undefined): readonly BrowserStep[] | string {
  if (value?.kind !== 'array' || value.items.length === 0 || value.items.length > MOST_STEPS)
    return 'a list of one to twenty steps'
  const steps: BrowserStep[] = []
  for (const [index, item] of value.items.entries()) {
    const step = stepOf(item)
    if (typeof step === 'string') return `step ${String(index + 1)}: ${step}`
    steps.push(step)
  }
  return steps
}
