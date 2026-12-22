import { computeAccessibleName, getRole } from 'dom-accessibility-api'
import type { PageTreeNode } from '@omne-harness/browser-host-local/host-protocol'
import { frameOf } from './frames.ts'
import { idOf } from './nodes.ts'

const MAX_NODES = 20_000
const FRAME_DEPTH = 3
const SKIPPED = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'BR'])
const UNSAFE_URL_SCHEME = /^(?:javascript|data):/iu
/** Controls a site draws from plain elements: they are listed as buttons when they show as pointer targets. */
const PLAIN = new Set(['generic', 'gridcell', 'cell', 'group'])
const PLAIN_LABEL_CHARS = 80
const MAX_PLAIN_BUTTONS = 48

/** By tag, not by class: a node of a frame belongs to that frame's own classes. */
export const isTag = <K extends keyof HTMLElementTagNameMap>(
  element: Element,
  tag: K,
): element is HTMLElementTagNameMap[K] => element.localName === tag
const editable = (element: Element): element is HTMLElement =>
  (element as Partial<HTMLElement>).isContentEditable === true
const ELEMENT = 1
const TEXT = 3

const attribute = (element: Element, name: string) => element.getAttribute(`aria-${name}`)

function roleOf(element: Element): string {
  if (element.localName === 'p') return 'paragraph'
  if (isTag(element, 'select') && !element.multiple && element.size <= 1)
    return element.getAttribute('role') ?? 'combobox'
  if (isTag(element, 'input') && element.type === 'password') return 'textbox'
  if (editable(element) && !element.hasAttribute('role')) {
    const around = element.parentElement
    if (around === null || !editable(around)) return 'textbox'
  }
  const role = getRole(element)
  return role === null || role === 'presentation' || role === 'none' ? 'generic' : role
}

const TOGGLES = ['checked', 'expanded', 'selected'] as const

function statesOf(element: Element): string[] {
  const native = element as Partial<HTMLInputElement & HTMLOptionElement>
  const on: Record<string, boolean> = {
    disabled: element.matches(':disabled') || attribute(element, 'disabled') === 'true',
    checked: native.checked === true,
    expanded: isTag(element, 'details') && element.open,
    selected: isTag(element, 'option') && element.selected,
    required: native.required === true || attribute(element, 'required') === 'true',
    readonly: native.readOnly === true || attribute(element, 'readonly') === 'true',
    focused: element.ownerDocument.activeElement === element && element.localName !== 'body',
  }
  for (const name of TOGGLES) {
    const said = attribute(element, name)
    if (said === 'true' || said === 'mixed') on[name] = true
  }
  return ['disabled', 'checked', 'expanded', 'selected', 'required', 'readonly', 'focused'].filter(
    name => on[name],
  )
}

const VALUELESS = new Set(['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image'])

function valueOf(element: Element, role: string): string | null {
  if (isTag(element, 'select')) return element.selectedOptions[0]?.label ?? ''
  if (isTag(element, 'textarea')) return element.value
  if (isTag(element, 'input')) return VALUELESS.has(element.type) ? null : element.value
  if (editable(element) && role === 'textbox') return element.innerText
  if (role === 'link') {
    const href = (element as Partial<HTMLAnchorElement>).href
    return typeof href === 'string' && href !== '' && !UNSAFE_URL_SCHEME.test(href) ? href : null
  }
  return attribute(element, 'valuetext') ?? attribute(element, 'valuenow')
}

export const isSecret = (element: Element): boolean =>
  isTag(element, 'input') &&
  (element.type === 'password' ||
    getComputedStyle(element).getPropertyValue('-webkit-text-security') === 'disc')

const boxed = (element: Element): boolean => {
  const box = element.getBoundingClientRect()
  return box.width > 0 && box.height > 0
}

function plainButton(element: Element): string | undefined {
  if (element.childElementCount > 4 || !boxed(element)) return undefined
  const label = (
    element.getAttribute('aria-label') ??
    (element as HTMLElement).innerText ??
    ''
  ).trim()
  if (label === '' || label.length > PLAIN_LABEL_CHARS) return undefined
  if (element.matches('[role=gridcell],[onclick],[tabindex="0"],[aria-haspopup]')) return label
  if (getComputedStyle(element).cursor !== 'pointer') return undefined
  const around = element.parentElement
  return around === null || getComputedStyle(around).cursor !== 'pointer' ? label : undefined
}

/** Whether what is in an element can show. One that only lays out its children has no box of its own to ask about. */
const drawn = (element: Element): boolean =>
  element.checkVisibility() ||
  isTag(element, 'option') ||
  getComputedStyle(element).display === 'contents'

class Reader {
  readonly nodes: PageTreeNode[] = []
  #plain = 0

  document(page: Document, parent: number | null, depth: number): void {
    const root = page.body as HTMLElement | null
    if (root === null) return
    const node = idOf(page.documentElement)
    this.#add({ node, role: 'RootWebArea', name: page.title, parent })
    this.#children(root, node, depth)
  }

  #add(
    node: Pick<PageTreeNode, 'node' | 'role' | 'name' | 'parent'> & Partial<PageTreeNode>,
  ): void {
    this.nodes.push({ states: [], value: null, secret: false, ...node })
  }

  #children(of: Element, parent: number, depth: number): void {
    const from: ParentNode = of.shadowRoot ?? of
    const slotted = isTag(of, 'slot') ? of.assignedNodes() : []
    for (const child of slotted.length > 0 ? slotted : from.childNodes) {
      if (this.nodes.length >= MAX_NODES) return
      if (child.nodeType === TEXT) this.#text(child as Text, parent)
      else if (child.nodeType === ELEMENT) this.#element(child as Element, parent, depth)
    }
  }

  #text(text: Text, parent: number): void {
    const name = text.data.replace(/\s+/gu, ' ').trim()
    if (name === '') return
    const around = text.parentElement
    if (around !== null && getComputedStyle(around).visibility !== 'visible') return
    this.#add({ node: idOf(text), role: 'StaticText', name, parent })
  }

  #element(element: Element, parent: number, depth: number): void {
    if (SKIPPED.has(element.tagName) || attribute(element, 'hidden') === 'true') return
    if (!drawn(element)) return
    const role = roleOf(element)
    const node = idOf(element)
    const seen = getComputedStyle(element).visibility === 'visible'
    const plain = seen && PLAIN.has(role) ? this.#plainName(element) : undefined
    const frame = seen ? frameOf(element) : undefined
    if (seen)
      this.#add({
        ...(frame === undefined ? {} : { frame }),
        node,
        role: plain === undefined ? role : 'button',
        name: plain ?? (role === 'generic' || role === 'paragraph' ? '' : this.#name(element)),
        states: statesOf(element),
        value: valueOf(element, role),
        secret: isSecret(element),
        parent,
      })
    if (isTag(element, 'iframe')) {
      const inside = depth < FRAME_DEPTH ? element.contentDocument : null
      if (inside !== null) this.document(inside, seen ? node : parent, depth + 1)
      return
    }
    if (isTag(element, 'textarea')) return
    this.#children(element, seen ? node : parent, depth)
  }

  #plainName(element: Element): string | undefined {
    if (this.#plain >= MAX_PLAIN_BUTTONS) return undefined
    const label = plainButton(element)
    if (label !== undefined) this.#plain += 1
    return label
  }

  #name(element: Element): string {
    try {
      return computeAccessibleName(element)
    } catch {
      return element.getAttribute('aria-label') ?? ''
    }
  }
}

/** What the page shows, as elements with their roles and names; frames of the same origin are read in place. */
export function treeOf(page: Document): readonly PageTreeNode[] {
  const reader = new Reader()
  reader.document(page, null, 0)
  return reader.nodes
}
