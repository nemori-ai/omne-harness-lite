// What the person sees and is asked while they have their hands in the page: how the pointer looks, where the caret is,
// and the controls that would open a window of the system. The host tells it on; answers come back here.
import { isTag } from './tree.ts'

type Tell = (body: Readonly<Record<string, unknown>>) => void
type Place = Readonly<{ x: number; y: number; width: number; height: number }>
type Answer = Readonly<{ index?: number; value?: string }> | null

const OPTIONS = 500
const LABEL = 200
const LINK = 2048
const SELECTION = 10_000
const TIME = /^(?:date|time|datetime-local|month|week|color)$/u

const placeOf = ({ left, top, width, height }: DOMRect): Place => ({
  x: left,
  y: top,
  width,
  height,
})

const edits = (element: Element): boolean =>
  (element as Partial<HTMLElement>).isContentEditable === true ||
  isTag(element, 'textarea') ||
  (isTag(element, 'input') && element.selectionStart !== null)

function changed(control: HTMLElement): void {
  for (const type of ['input', 'change'])
    control.dispatchEvent(new Event(type, { bubbles: true, composed: true }))
}

/** Writes a value the way the page's own scripts do not hear, so that its frameworks take the event as the person's. */
function write(control: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(control, value)
  changed(control)
}

const overText = (target: Element, { clientX, clientY }: MouseEvent): boolean =>
  [...target.childNodes].some(node => {
    if (node.nodeType !== Node.TEXT_NODE || node.textContent?.trim() === '') return false
    const range = document.createRange()
    range.selectNodeContents(node)
    return [...range.getClientRects()].some(
      box =>
        clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom,
    )
  })

/** `auto` is for whoever draws the pointer to work out, as an engine does. */
function pointerOver(target: Element, event: MouseEvent): string {
  const { cursor } = getComputedStyle(target)
  // A picture of the page's own is drawn by the page's engine only; the word after it is what stands in for it.
  const named = cursor.split(',').at(-1)?.trim() ?? 'default'
  if (named !== 'auto') return named
  if (target.closest('a[href]') !== null) return 'pointer'
  return edits(target) || overText(target, event) ? 'text' : 'default'
}

export function besideThePerson(tell: Tell, sealed: () => boolean) {
  const at = { x: 0, y: 0 }
  let cursor = ''
  let answering: ((answer: NonNullable<Answer>) => void) | undefined
  const targetOf = (event: Event) => event.composedPath()[0] as Partial<Element> | undefined

  const ask = (
    what: string,
    place: Place,
    more: Readonly<Record<string, unknown>>,
    answered: typeof answering,
  ) => {
    answering = answered
    tell({ kind: 'ask', what, place, at: { ...at }, ...more })
  }

  addEventListener(
    'mousemove',
    event => {
      at.x = event.clientX
      at.y = event.clientY
      const target = targetOf(event)
      if (!(target instanceof Element)) return
      const next = pointerOver(target, event)
      if (next === cursor) return
      cursor = next
      tell({ kind: 'cursor', cursor })
    },
    { capture: true, passive: true },
  )

  const caret = () => {
    if (sealed()) return
    let field = document.activeElement
    while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement
    if (field === null || field === document.body || isTag(field, 'iframe') || !edits(field))
      return tell({ kind: 'caret', place: null })
    const chosen = document.getSelection()
    const line =
      (field as HTMLElement).isContentEditable && chosen !== null && chosen.rangeCount > 0
        ? chosen.getRangeAt(0).getBoundingClientRect()
        : undefined
    const box = line !== undefined && line.height > 0 ? line : field.getBoundingClientRect()
    tell({ kind: 'caret', place: placeOf(box), at: { ...at } })
  }
  for (const type of ['focusin', 'focusout', 'input'])
    addEventListener(type, () => setTimeout(caret), { capture: true, passive: true })

  function askOption(select: HTMLSelectElement): void {
    const options = [...select.options]
      .slice(0, OPTIONS)
      .map(({ label, disabled, parentNode }) => ({
        label: label.slice(0, LABEL),
        disabled: disabled || (parentNode instanceof HTMLOptGroupElement && parentNode.disabled),
      }))
    const place = placeOf(select.getBoundingClientRect())
    ask('option', place, { options, chosen: select.selectedIndex }, ({ index }) => {
      if (index === undefined || select.options[index] === undefined) return
      select.selectedIndex = index
      changed(select)
    })
  }

  function askValue(input: HTMLInputElement): void {
    const { type, value, min, max, step } = input
    const place = placeOf(input.getBoundingClientRect())
    ask('value', place, { type, value, min, max, step }, answer => {
      if (answer.value !== undefined) write(input, answer.value)
    })
  }

  /** Asks the person instead of the control that would open a window of the system; false for any other. */
  function asksFor(control: Element): boolean {
    if (control.matches(':disabled')) return false
    if (isTag(control, 'select')) askOption(control)
    else if (isTag(control, 'input') && TIME.test(control.type)) askValue(control)
    else return false
    return true
  }

  // The last to hear it: a page that has a menu of its own has kept the event by now.
  addEventListener('contextmenu', event => {
    if (event.defaultPrevented) return
    event.preventDefault()
    const target = targetOf(event)
    if (sealed() || !(target instanceof Element)) return
    const link = target.closest<HTMLAnchorElement>('a[href]')?.href
    const image = isTag(target, 'img') ? target.currentSrc : undefined
    const text = document.getSelection()?.toString().slice(0, SELECTION) ?? ''
    ask(
      'menu',
      { x: event.clientX, y: event.clientY, width: 0, height: 0 },
      {
        text,
        edits: edits(target),
        ...(link === undefined ? {} : { link: link.slice(0, LINK) }),
        ...(image === undefined || image.length > LINK ? {} : { image }),
      },
      undefined,
    )
  })
  // The engine would take it over as a drag of the system, under the person's own pointer.
  addEventListener('dragstart', event => event.preventDefault(), true)

  return {
    asksFor,
    answered(answer: Answer): void {
      const waiting = answering
      answering = undefined
      if (answer !== null) waiting?.(answer)
    },
  }
}
