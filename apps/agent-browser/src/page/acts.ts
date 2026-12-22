import type {
  PageBox,
  PageDirection,
  PagePoint,
  PageProbe,
} from '@omne-harness/browser-host-local/host-protocol'
import { closedFrames, frameOf } from './frames.ts'
import { elementOf, idOf } from './nodes.ts'
import { isTag } from './tree.ts'

const NOT_TYPED = new Set(
  'button submit reset checkbox radio file image range color hidden'.split(' '),
)

function kindOf(element: HTMLElement): PageProbe['kind'] {
  if (element.matches(':disabled') || element.getAttribute('aria-disabled') === 'true')
    return 'disabled'
  if (isTag(element, 'select')) return 'select'
  if (isTag(element, 'textarea') || element.isContentEditable) return 'editable'
  if (isTag(element, 'input') && !NOT_TYPED.has(element.type) && !element.readOnly)
    return element.getAttribute('role') === 'combobox' && element.readOnly ? 'combobox' : 'editable'
  const popup = element.getAttribute('aria-haspopup')
  const role = element.getAttribute('role')?.toLowerCase()
  return role === 'combobox' || role === 'listbox' || popup === 'listbox' || popup === 'menu'
    ? 'combobox'
    : 'other'
}

/** The element at a point of a document, through the shadow trees that hide it from the document. */
function topAt(root: Document | ShadowRoot, x: number, y: number): Element | null {
  const found = root.elementFromPoint(x, y)
  const inside = found?.shadowRoot
  return inside === null || inside === undefined ? found : (topAt(inside, x, y) ?? found)
}

function within(inner: Node | null, outer: Node): boolean {
  for (let at = inner; at !== null; at = at.parentNode ?? (at as Partial<ShadowRoot>).host ?? null)
    if (at === outer) return true
  return false
}

/** A label or a thin wrapper drawn over the control still takes a click to it. */
function thinOver(top: Element, box: DOMRect, element: Element): boolean {
  if (!within(element, top)) return false
  const over = top.getBoundingClientRect()
  return over.width <= Math.max(box.width * 8, 360) && over.height <= Math.max(box.height * 4, 120)
}

type Reach = Omit<PageProbe, 'kind'> & { readonly inView: boolean }

/** Where a point of an element is in the viewport of this script's page, and what is over it on the way up. */
function reachAt(element: HTMLElement, at: PagePoint, taken: (top: Element) => boolean): Reach {
  let { x, y } = at
  let page = element.ownerDocument
  let top = topAt(page, x, y)
  let clear = top !== null && taken(top)
  for (let frame = page.defaultView?.frameElement; frame; frame = page.defaultView?.frameElement) {
    const around = frame.getBoundingClientRect()
    x += around.left + frame.clientLeft
    y += around.top + frame.clientTop
    page = frame.ownerDocument
    const over = topAt(page, x, y)
    if (clear && over !== frame) {
      clear = false
      top = over
    }
  }
  const view = page.defaultView
  const inView = view !== null && x >= 0 && y >= 0 && x <= view.innerWidth && y <= view.innerHeight
  return clear ? { x, y, inView } : { x, y, inView, obscuredBy: top === null ? null : idOf(top) }
}

function reach(element: HTMLElement): Reach | undefined {
  const box = element.getBoundingClientRect()
  if (box.width <= 0 || box.height <= 0) return undefined
  const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  return reachAt(element, middle, top => within(top, element) || thinOver(top, box, element))
}

const reachable = (found: Reach | undefined): boolean =>
  found !== undefined && found.inView && found.obscuredBy === undefined

function bringIntoView(element: HTMLElement): void {
  const middle = { block: 'center', inline: 'center', behavior: 'instant' } as const
  for (let at = element.ownerDocument.defaultView; at?.frameElement; at = at.parent as typeof at)
    at.frameElement.scrollIntoView(middle)
  element.scrollIntoView(middle)
}

export function probe(node: number): PageProbe | null {
  const element = elementOf(node)
  if (element === undefined) return null
  const kind = kindOf(element)
  let found = reach(element)
  if (!reachable(found)) {
    bringIntoView(element)
    found = reach(element)
  }
  if (found === undefined) return { kind, x: 0, y: 0, obscuredBy: null }
  const { inView: _seen, ...at } = found
  return { kind, ...at }
}

/** Puts the caret in a field with all it holds chosen, so that what is typed next takes its place. */
export function take(node: number): boolean {
  const element = elementOf(node)
  if (element === undefined) return false
  element.focus()
  if (isTag(element, 'input') || isTag(element, 'textarea')) element.select()
  else element.ownerDocument.getSelection()?.selectAllChildren(element)
  return true
}

/** Clears what `take` chose; typing nothing over a selection leaves it, so an empty fill goes this way. */
export function empty(): void {
  document.execCommand('delete')
}

export function typed(node: number, secret: boolean): void {
  const element = elementOf(node)
  if (element === undefined) return
  element.dispatchEvent(new Event('change', { bubbles: true }))
  if (secret) element.style.setProperty('-webkit-text-security', 'disc')
}

const plain = (text: string | null | undefined): string => (text ?? '').trim().toLowerCase()

function best<T>(items: readonly T[], wanted: string, says: (item: T) => readonly string[]) {
  const goal = plain(wanted)
  return (
    items.find(item => says(item).includes(wanted)) ??
    items.find(item => says(item).some(text => plain(text) === goal)) ??
    items.find(item => says(item).some(text => plain(text).includes(goal)))
  )
}

export function choose(node: number, option: string): boolean {
  const element = elementOf(node)
  if (element === undefined || !isTag(element, 'select')) return false
  const found = best([...element.options], option, each => [each.label, each.text, each.value])
  if (found === undefined) return false
  element.value = found.value
  element.dispatchEvent(new Event('input', { bubbles: true }))
  element.dispatchEvent(new Event('change', { bubbles: true }))
  return true
}

const CHOICES =
  '[role="option"],[role="menuitem"],[role="menuitemradio"],li[data-value],button[role="option"]'

export function choiceOf(node: number, option: string): number | null {
  const page = elementOf(node)?.ownerDocument ?? document
  const shown = [...page.querySelectorAll<HTMLElement>(CHOICES)].filter(each => {
    const box = each.getBoundingClientRect()
    return box.width > 0 && box.height > 0
  })
  const found = best(shown, option, each => [
    each.innerText.trim(),
    each.getAttribute('aria-label') ?? '',
  ])
  return found === undefined ? null : idOf(found)
}

const STEP = 0.85

export function scroll(direction: PageDirection, node: number | null): boolean {
  const element = node === null ? undefined : elementOf(node)
  if (node !== null && element === undefined) return false
  const height = element?.clientHeight ?? innerHeight
  const step = Math.round((height || innerHeight) * STEP)
  const target = element ?? window
  const by = { up: -step, down: step }
  if (direction === 'up' || direction === 'down')
    target.scrollBy({ top: by[direction], behavior: 'instant' })
  else {
    const end = (element ?? document.documentElement).scrollHeight
    target.scrollTo({ top: direction === 'top' ? 0 : end, behavior: 'instant' })
  }
  return true
}

export function reveal(node: number): boolean {
  const element = elementOf(node)
  if (element === undefined) return false
  bringIntoView(element)
  return true
}

export function box(node: number): PageBox | null {
  const element = elementOf(node)
  if (element === undefined) return null
  if (reach(element)?.inView !== true) bringIntoView(element)
  const at = reach(element)
  if (at === undefined) return null
  const { width, height } = element.getBoundingClientRect()
  const left = Math.max(0, at.x - width / 2)
  const top = Math.max(0, at.y - height / 2)
  return {
    x: left,
    y: top,
    width: Math.max(1, Math.min(innerWidth, at.x + width / 2) - left),
    height: Math.max(1, Math.min(innerHeight, at.y + height / 2) - top),
  }
}

const ACTIONABLE =
  'a[href],button,input,select,textarea,[contenteditable],[role=button],[role=link],[role=checkbox],[role=tab],[role=menuitem]'

export function hit(x: number, y: number): number | (PagePoint & { frame: string }) | null {
  const top = topAt(document, x, y)
  const frame = top === null ? undefined : frameOf(top)
  if (top !== null && frame !== undefined) {
    const box = top.getBoundingClientRect()
    return { frame, x: x - box.left - top.clientLeft, y: y - box.top - top.clientTop }
  }
  const found = top?.closest(ACTIONABLE)
  return found === null || found === undefined ? null : idOf(found)
}

export function through(name: string, x: number, y: number): Omit<PageProbe, 'kind'> | null {
  const element = closedFrames().find(([frame]) => frame === name)?.[1]
  if (element === undefined) return null
  const find = () => {
    const box = element.getBoundingClientRect()
    const at = { x: box.left + element.clientLeft + x, y: box.top + element.clientTop + y }
    return reachAt(element, at, top => top === element)
  }
  let found = find()
  if (!reachable(found)) {
    bringIntoView(element)
    found = find()
  }
  if (!found.inView) {
    // A frame taller than the view shows its middle; the point asked for is brought there instead.
    scrollBy({
      left: found.x - innerWidth / 2,
      top: found.y - innerHeight / 2,
      behavior: 'instant',
    })
    found = find()
  }
  const { inView: _seen, ...at } = found
  return at
}
