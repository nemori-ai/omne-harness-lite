import type { TryoutReason, TryoutStep } from '@omne-harness/interface-protocol'
import { framesIn, type FramedAt, type FramedPage, type FramedStep } from './framed.ts'
import { DRAWN_BY_ATTRIBUTE, PART_ATTRIBUTE } from '@omne-harness/shell-contract'

export type TryoutOptions = Readonly<{
  signal: AbortSignal
  settle?: (signal: AbortSignal) => Promise<boolean>
  framed?: FramedAt
}>

export type TryoutOutcome =
  | Readonly<{ kind: 'done'; threw?: string }>
  | Readonly<{ kind: 'refused'; reason: TryoutReason; parts?: readonly string[] }>
  | Readonly<{ kind: 'not-settled' }>

type Refused = Extract<TryoutOutcome, { kind: 'refused' }>

type DomGlobals = Window & typeof globalThis

const PART_SELECTOR = `[${PART_ATTRIBUTE}]`
const DRAWN_SELECTOR = `[${DRAWN_BY_ATTRIBUTE}]`
const SAYS_LIMIT = 240
const NAMES_LIMIT = 20
const SPECIAL_KEYS: Readonly<Record<string, Readonly<{ code: string; keyCode: number }>>> = {
  Enter: { code: 'Enter', keyCode: 13 },
  Escape: { code: 'Escape', keyCode: 27 },
  Tab: { code: 'Tab', keyCode: 9 },
  ' ': { code: 'Space', keyCode: 32 },
}

const isHidden = (element: Element): boolean => element.closest('[hidden], [inert]') !== null

function drawnParts(root: Document): readonly string[] {
  const seen = new Set<string>()
  for (const element of root.querySelectorAll(PART_SELECTOR)) {
    if (isHidden(element)) continue
    const name = element.getAttribute(PART_ATTRIBUTE)
    if (name) seen.add(name)
  }
  return [...seen]
}

function findTarget(root: Document, part: string, nth = 1): Element | undefined {
  const matches = [...root.querySelectorAll(PART_SELECTOR)].filter(
    each => !isHidden(each) && each.getAttribute(PART_ATTRIBUTE) === part,
  )
  return matches[nth - 1]
}

/** Invariant guard (IV-8): true if and only if this element sits inside a subtree drawn by a plugin held at this tenant's own layer. */
export const ownedByTenantPlugin = (element: Element): boolean =>
  (element.closest(DRAWN_SELECTOR)?.getAttribute(DRAWN_BY_ATTRIBUTE) ?? '') !== ''

/** Resolves one tryout step against the drawn document, refusing any missing or non-tenant-plugin part. */
export function resolveStep(root: Document, step: TryoutStep): Element | Refused {
  const target = findTarget(root, step.part, step.nth)
  if (target === undefined) return { kind: 'refused', reason: 'not-drawn', parts: drawnParts(root) }
  return ownedByTenantPlugin(target) ? target : { kind: 'refused', reason: 'not-yours' }
}

/** The parts that hold an isolated page now, each once. */
function framingParts(root: Document, framed: FramedAt | undefined): readonly string[] {
  if (framed === undefined) return []
  const named = framesIn(root.documentElement, framed).map(({ frame }) =>
    frame.closest(PART_SELECTOR)?.getAttribute(PART_ATTRIBUTE),
  )
  return [...new Set(named.filter(name => typeof name === 'string' && name !== ''))] as string[]
}

/** The isolated pages in the part of a step that names a control: in every part of that name, unless it names which one. Whose they are is what IV-8 asks of: the part around them may be the application's own. */
function framedTarget(
  root: Document,
  step: TryoutStep,
  framed: FramedAt | undefined,
): readonly FramedPage[] | Refused {
  const parts =
    step.nth === undefined
      ? [...root.querySelectorAll(PART_SELECTOR)].filter(
          each => !isHidden(each) && each.getAttribute(PART_ATTRIBUTE) === step.part,
        )
      : [findTarget(root, step.part, step.nth)].filter(each => each !== undefined)
  const pages = framed === undefined ? [] : parts.flatMap(part => framesIn(part, framed))
  if (pages.length === 0)
    return { kind: 'refused', reason: 'not-drawn', parts: framingParts(root, framed) }
  const own = pages.filter(({ frame }) => ownedByTenantPlugin(frame))
  return own.length === 0 ? { kind: 'refused', reason: 'not-yours' } : own.map(({ page }) => page)
}

/** Pre-flight batch guard (IV-8): if any step in the batch fails ownership or presence, the whole batch is refused before any step executes. */
export function checkAllSteps(
  root: Document,
  steps: readonly TryoutStep[],
  framed?: FramedAt,
): Refused | null {
  for (const step of steps) {
    const resolved =
      step.control === undefined ? resolveStep(root, step) : framedTarget(root, step, framed)
    if ('kind' in resolved) return resolved
  }
  return null
}

function errorWords(thrown: unknown): string {
  const raw =
    thrown instanceof Error
      ? `${thrown.name}${thrown.message === '' ? '' : `: ${thrown.message}`}`
      : String(thrown)
  const one = raw.replace(/\s+/gu, ' ').trim()
  return one.length <= SAYS_LIMIT ? one : `${one.slice(0, SAYS_LIMIT - 1)}…`
}

function findField(target: Element): HTMLElement | null {
  if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return target as HTMLElement
  return target.querySelector<HTMLElement>('input, textarea')
}

function writeNativeValue(field: HTMLElement, text: string, view: DomGlobals): void {
  const previous = (field as HTMLInputElement | HTMLTextAreaElement).value
  const proto =
    field.tagName === 'TEXTAREA'
      ? view.HTMLTextAreaElement.prototype
      : view.HTMLInputElement.prototype
  Reflect.set(proto, 'value', text, field)
  const tracker = (field as unknown as { _valueTracker?: { setValue(v: string): void } })
    ._valueTracker
  if (tracker !== undefined) tracker.setValue(previous !== text ? previous : text === '' ? ' ' : '')
}

function typeInto(target: Element, text: string, view: DomGlobals): void {
  const field = findField(target)
  if (field === null) {
    target.textContent = text
    return
  }
  field.focus()
  writeNativeValue(field, text, view)
  field.dispatchEvent(new view.Event('input', { bubbles: true }))
  field.dispatchEvent(new view.Event('change', { bubbles: true }))
}

function clickOn(target: Element): void {
  const control = target.matches('button, a[href], input')
    ? (target as HTMLElement)
    : (target.querySelector<HTMLElement>(
        'button, a[href], [role="button"], input[type="submit"]',
      ) ?? (target as HTMLElement))
  control.click()
}

function keyMeta(key: string): Readonly<{ code: string; keyCode: number }> {
  const known = SPECIAL_KEYS[key]
  if (known !== undefined) return known
  const single = key.length === 1
  const code = single && /[a-z]/iu.test(key) ? `Key${key.toUpperCase()}` : key
  return { code, keyCode: single ? key.charCodeAt(0) : 0 }
}

function pressKey(target: Element, key: string, view: DomGlobals): void {
  const focusable = findField(target) ?? (target as HTMLElement)
  focusable.focus()
  const { code, keyCode } = keyMeta(key)
  const init: KeyboardEventInit = {
    key,
    code,
    keyCode,
    which: keyCode,
    bubbles: true,
    cancelable: true,
  }
  const active = focusable.dispatchEvent(new view.KeyboardEvent('keydown', init))
  const form =
    key === 'Enter' && focusable.tagName === 'INPUT' ? (focusable as HTMLInputElement).form : null
  if (active && form !== null) {
    form.dispatchEvent(new view.Event('submit', { bubbles: true, cancelable: true }))
  }
  focusable.dispatchEvent(new view.KeyboardEvent('keyup', init))
}

function performStep(step: TryoutStep, target: Element, view: DomGlobals): void {
  if (step.do === 'click') clickOn(target)
  else if (step.do === 'type') typeInto(target, step.text, view)
  else pressKey(target, step.key, view)
}

const framedStep = (step: TryoutStep, control: string): FramedStep =>
  step.do === 'click'
    ? { do: 'click', control }
    : step.do === 'type'
      ? { do: 'type', control, text: step.text }
      : { do: 'key', control, key: step.key }

/** Has the first page that holds the control act on it; undefined when it did, else why the steps end here. */
async function performFramed(
  step: FramedStep,
  pages: readonly FramedPage[],
  signal: AbortSignal,
): Promise<string | undefined> {
  const there: string[] = []
  for (const page of pages) {
    const said = await page.step(step, signal)
    if (said === undefined)
      return `was sent to the page drawn there, which did not answer: whether it was done is not known`
    if (said.did === 'done') return undefined
    there.push(...said.controls.map(({ name }) => name))
  }
  const left = there.length - NAMES_LIMIT
  const more = left > 0 ? `, and ${String(left)} more` : ''
  const names =
    there.length === 0
      ? 'it has no controls'
      : `it has: ${there.slice(0, NAMES_LIMIT).join(', ')}${more}`
  return `was not done: the page drawn there has no control ${JSON.stringify(step.control)}; ${names}`
}

function observeWindowErrors(view: Window, record: (words: string) => void): () => void {
  const onError = (event: ErrorEvent): void => record(errorWords(event.error ?? event.message))
  const onRejection = (event: PromiseRejectionEvent): void => record(errorWords(event.reason))
  view.addEventListener('error', onError)
  view.addEventListener('unhandledrejection', onRejection)
  return () => {
    view.removeEventListener('error', onError)
    view.removeEventListener('unhandledrejection', onRejection)
  }
}

async function runVerifiedSteps(
  root: Document,
  view: DomGlobals,
  steps: readonly TryoutStep[],
  options: TryoutOptions,
  recordError: (words: string) => void,
): Promise<TryoutOutcome> {
  for (const [index, step] of steps.entries()) {
    if (options.signal.aborted) return { kind: 'not-settled' }
    if (step.control === undefined) {
      const target = resolveStep(root, step)
      if ('kind' in target) return target
      try {
        performStep(step, target, view)
      } catch (thrown) {
        recordError(errorWords(thrown))
      }
    } else {
      const pages = framedTarget(root, step, options.framed)
      if ('kind' in pages) return pages
      const ended = await performFramed(framedStep(step, step.control), pages, options.signal)
      if (ended !== undefined) {
        const after = index + 1 < steps.length ? '; the steps after it were not run' : ''
        return { kind: 'done', threw: `step ${String(index + 1)} ${ended}${after}` }
      }
    }
    if (options.settle !== undefined && !(await options.settle(options.signal)))
      return { kind: 'not-settled' }
  }
  return { kind: 'done' }
}

/** Validates that every step lands inside a part drawn by this tenant's own plugin before running any step. */
export async function tryout(
  root: Document,
  steps: readonly TryoutStep[],
  options: TryoutOptions,
): Promise<TryoutOutcome> {
  const view = root.defaultView
  if (view === null) return { kind: 'not-settled' }
  const refused = checkAllSteps(root, steps, options.framed)
  if (refused !== null) return refused

  let caught: string | undefined
  const recordError = (words: string): void => {
    caught ??= words
  }
  const stopErrors = observeWindowErrors(view, recordError)
  try {
    const outcome = await runVerifiedSteps(root, view as DomGlobals, steps, options, recordError)
    if (outcome.kind !== 'done') return outcome
    const said = [caught, outcome.threw].filter(each => each !== undefined)
    return said.length === 0 ? { kind: 'done' } : { kind: 'done', threw: said.join('; ') }
  } finally {
    stopErrors()
  }
}
