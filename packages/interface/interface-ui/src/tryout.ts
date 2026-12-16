import type { TryoutReason, TryoutStep } from '@omne-harness/interface-protocol'
import { DRAWN_BY_ATTRIBUTE, PART_ATTRIBUTE } from '@omne-harness/shell-contract'

export type TryoutOptions = Readonly<{
  signal: AbortSignal
  settle?: (signal: AbortSignal) => Promise<boolean>
}>

export type TryoutOutcome =
  | Readonly<{ kind: 'done'; threw?: string }>
  | Readonly<{ kind: 'refused'; reason: TryoutReason; parts?: readonly string[] }>
  | Readonly<{ kind: 'not-settled' }>

type DomGlobals = Window & typeof globalThis

const PART_SELECTOR = `[${PART_ATTRIBUTE}]`
const DRAWN_SELECTOR = `[${DRAWN_BY_ATTRIBUTE}]`
const SAYS_LIMIT = 240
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
    const name = element.getAttribute(PART_ATTRIBUTE) ?? ''
    if (name !== '') seen.add(name)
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
export function resolveStep(
  root: Document,
  step: TryoutStep,
): Element | Extract<TryoutOutcome, { kind: 'refused' }> {
  const target = findTarget(root, step.part, step.nth)
  if (target === undefined) return { kind: 'refused', reason: 'not-drawn', parts: drawnParts(root) }
  return ownedByTenantPlugin(target) ? target : { kind: 'refused', reason: 'not-yours' }
}

/** Pre-flight batch guard (IV-8): if any step in the batch fails ownership or presence, the whole batch is refused before any step executes. */
export function checkAllSteps(
  root: Document,
  steps: readonly TryoutStep[],
): Extract<TryoutOutcome, { kind: 'refused' }> | null {
  for (const step of steps) {
    const resolved = resolveStep(root, step)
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
  const desc = Object.getOwnPropertyDescriptor(proto, 'value')
  desc?.set?.call(field, text)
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
): Promise<'done' | Exclude<TryoutOutcome, { kind: 'done' }>> {
  for (const step of steps) {
    if (options.signal.aborted) return { kind: 'not-settled' }
    const target = resolveStep(root, step)
    if ('kind' in target) return target
    try {
      performStep(step, target, view)
    } catch (thrown) {
      recordError(errorWords(thrown))
    }
    if (options.settle !== undefined && !(await options.settle(options.signal)))
      return { kind: 'not-settled' }
  }
  return 'done'
}

/** Validates that every step lands inside a part drawn by this tenant's own plugin before running any step. */
export async function tryout(
  root: Document,
  steps: readonly TryoutStep[],
  options: TryoutOptions,
): Promise<TryoutOutcome> {
  const view = root.defaultView
  if (view === null) return { kind: 'not-settled' }
  const refused = checkAllSteps(root, steps)
  if (refused !== null) return refused

  let caught: string | undefined
  const recordError = (words: string): void => {
    caught ??= words
  }
  const stopErrors = observeWindowErrors(view, recordError)
  try {
    const status = await runVerifiedSteps(root, view as DomGlobals, steps, options, recordError)
    if (status !== 'done') return status
    return caught === undefined ? { kind: 'done' } : { kind: 'done', threw: caught }
  } finally {
    stopErrors()
  }
}
