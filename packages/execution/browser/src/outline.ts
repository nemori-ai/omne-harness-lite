import {
  isSignInSubmit,
  PASSWORD_MASK,
  signInFieldOf,
  type ElementRef,
  type OutlineItem,
  type SignInFieldName,
} from '@omne-harness/execution-environment-contract'
import type { NodeId, TreeNode } from './backend.ts'

/** The roles an outline lists: what an agent acts on, the headings that say where it is, and live status/alerts. */
export const OUTLINE_ROLES: ReadonlySet<string> = new Set([
  'heading',
  'button',
  'link',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'option',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'menuitem',
  'slider',
  'spinbutton',
  'dialog',
  'alert',
  'status',
])
const NAME_CHARS = 80
const encoder = new TextEncoder()
const bytesOf = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength
const clipped = (text: string, chars: number) => {
  const points = [...text.replace(/\s+/g, ' ').trim()]
  return points.length <= chars ? points.join('') : `${points.slice(0, chars - 1).join('')}…`
}

export type RefFor = (node: NodeId) => ElementRef

const CHROME_LANDMARKS: ReadonlySet<string> = new Set(['navigation', 'banner', 'contentinfo'])

function isUnderChrome(
  node: TreeNode,
  byNode: ReadonlyMap<NodeId, TreeNode>,
  cache: Map<NodeId, boolean>,
): boolean {
  const hit = cache.get(node.node)
  if (hit !== undefined) return hit
  let result = false
  for (let at = node.parent; at !== null;) {
    const ancestor = byNode.get(at)
    if (ancestor === undefined) break
    if (CHROME_LANDMARKS.has(ancestor.role)) {
      result = true
      break
    }
    if (ancestor.role === 'main' || ancestor.role === 'dialog') break
    at = ancestor.parent
  }
  cache.set(node.node, result)
  return result
}

export function signInFieldsOf(
  tree: readonly TreeNode[],
): readonly { readonly name: SignInFieldName; readonly node: NodeId }[] {
  const fields: { name: SignInFieldName; node: NodeId }[] = []
  for (const node of tree) {
    const name =
      node.role === 'textbox'
        ? signInFieldOf({ password: node.secret, name: node.name })
        : undefined
    if (name !== undefined && !fields.some(field => field.name === name))
      fields.push({ name, node: node.node })
  }
  return fields
}

export const signInSubmitOf = (tree: readonly TreeNode[]): NodeId | undefined =>
  tree.find(node => node.role === 'button' && isSignInSubmit(node.name))?.node

export function itemOf(node: TreeNode, ref: RefFor): OutlineItem {
  return {
    ref: ref(node.node),
    role: node.role,
    name: clipped(node.name, NAME_CHARS),
    states: node.states,
  }
}

/** The items in order while their list as JSON fits the budget in bytes, and how many were left out. */
function within(
  items: readonly OutlineItem[],
  budget: number,
): { items: OutlineItem[]; more: number } {
  const kept: OutlineItem[] = []
  let used = 1
  for (const item of items) {
    const size = bytesOf(item) + 1
    if (used + size > budget) break
    kept.push(item)
    used += size
  }
  return { items: kept, more: items.length - kept.length }
}

const listed = (tree: readonly TreeNode[]) => tree.filter(node => OUTLINE_ROLES.has(node.role))

const FORM_CONTROL_ROLES: ReadonlySet<string> = new Set([
  'dialog',
  'alert',
  'status',
  'textbox',
  'searchbox',
  'combobox',
  'listbox',
  'checkbox',
  'radio',
  'switch',
  'spinbutton',
  'slider',
])

const MONTH_HEADER =
  /^(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+\d{4}|\d{4}\s*年\s*\d{1,2}\s*月)$/iu

function contextualizeCalendarDays(tree: readonly TreeNode[]): readonly TreeNode[] {
  let activeMonth: string | null = null
  let nonCalendarSeen = 0
  return tree.map(node => {
    const trimmed = node.name.trim()
    if (MONTH_HEADER.test(trimmed)) {
      activeMonth = trimmed
      nonCalendarSeen = 0
      return node
    }
    if (activeMonth !== null) {
      if ((node.role === 'button' || node.role === 'gridcell') && /^\d{1,2}$/u.test(trimmed)) {
        nonCalendarSeen = 0
        return { ...node, name: `${trimmed} (${activeMonth})` }
      }
      if (
        /^(?:su|mo|tu|we|th|fr|sa|sun|mon|tue|wed|thu|fri|sat|日|一|二|三|四|五|六)$/iu.test(
          trimmed,
        )
      ) {
        return node
      }
      if (OUTLINE_ROLES.has(node.role) && trimmed.length > 0) {
        nonCalendarSeen += 1
        if (nonCalendarSeen > 2) activeMonth = null
      }
    }
    return node
  })
}

function prioritized(tree: readonly TreeNode[]): readonly TreeNode[] {
  const contextual = contextualizeCalendarDays(tree)
  const nodes = listed(contextual)
  const byNode = new Map(contextual.map(node => [node.node, node]))
  const chromeCache = new Map<NodeId, boolean>()
  const linkCount = nodes.filter(node => node.role === 'link').length
  const hoistForms = linkCount > 12
  const forms: TreeNode[] = []
  const primary: TreeNode[] = []
  const links: TreeNode[] = []
  const chrome: TreeNode[] = []
  const unnamed: TreeNode[] = []
  for (const node of nodes) {
    const named = node.name.trim().length > 0
    if (
      !named &&
      node.role !== 'textbox' &&
      node.role !== 'searchbox' &&
      node.role !== 'combobox'
    ) {
      unnamed.push(node)
    } else if (isUnderChrome(node, byNode, chromeCache) && node.role === 'link') {
      chrome.push(node)
    } else if (hoistForms && FORM_CONTROL_ROLES.has(node.role)) {
      forms.push(node)
    } else if (hoistForms && node.role === 'link') {
      links.push(node)
    } else {
      primary.push(node)
    }
  }
  return [...forms, ...primary, ...links, ...chrome, ...unnamed]
}

export function outlineOf(tree: readonly TreeNode[], ref: RefFor, budget: number) {
  const optionsByParent = new Map<NodeId, string[]>()
  const popupByParent = new Map<NodeId, NodeId>()
  for (const node of tree) {
    if (node.parent === null) continue
    if (node.role === 'MenuListPopup') {
      popupByParent.set(node.parent, node.node)
      continue
    }
    if (node.role !== 'option') continue
    const label = clipped(node.name, 24)
    if (label.length === 0) continue
    const list = optionsByParent.get(node.parent) ?? []
    list.push(label)
    optionsByParent.set(node.parent, list)
  }
  const optionsOf = (node: TreeNode): readonly string[] => {
    const direct = optionsByParent.get(node.node)
    if (direct !== undefined) return direct
    const popup = popupByParent.get(node.node)
    return popup === undefined ? [] : (optionsByParent.get(popup) ?? [])
  }
  const enriched = (node: TreeNode): OutlineItem => {
    if (node.role !== 'combobox' && node.role !== 'listbox') return itemOf(node, ref)
    const opts = optionsOf(node)
    if (opts.length === 0) return itemOf(node, ref)
    const preview =
      opts.slice(0, 4).join(' | ') + (opts.length > 4 ? ` | +${String(opts.length - 4)}` : '')
    return {
      ref: ref(node.node),
      role: node.role,
      name: clipped(node.name, NAME_CHARS),
      states: [...node.states, `options=[${clipped(preview, 64)}]`],
    }
  }
  return within(
    prioritized(tree).map(node => enriched(node)),
    budget,
  )
}

export function matchesFor(
  tree: readonly TreeNode[],
  query: string,
  role: string | null,
  ref: RefFor,
  budget: number,
) {
  const contextual = contextualizeCalendarDays(tree)
  const normalized = query.trim().toLowerCase().replace(/\s+/g, ' ')
  const tokens = normalized
    .split(/[\s\-_/]+/u)
    .map(token => token.trim())
    .filter(Boolean)
  const haystackOf = (node: TreeNode) => {
    const val = node.secret || node.value === null ? '' : ` ${node.value}`
    return `${node.name}${val}`.toLowerCase().replace(/\s+/g, ' ')
  }
  const exact: TreeNode[] = []
  const multiToken: TreeNode[] = []
  const partial: TreeNode[] = []
  for (const node of contextual) {
    if ((role !== null && node.role !== role) || node.role === 'none') continue
    const hay = haystackOf(node)
    if (hay.includes(normalized)) exact.push(node)
    else if (tokens.length > 1 && tokens.every(token => hay.includes(token))) multiToken.push(node)
    else if (
      tokens.length > 1 &&
      OUTLINE_ROLES.has(node.role) &&
      tokens.filter(token => token.length >= 2 && hay.includes(token)).length >=
        Math.ceil(tokens.length * 0.6)
    )
      partial.push(node)
  }
  const combined = exact.length + multiToken.length > 0 ? [...exact, ...multiToken] : partial
  return within(
    combined.map(node => itemOf(node, ref)),
    budget,
  )
}

const keyOf = (item: Pick<OutlineItem, 'role' | 'name'>) => `${item.role}\u0000${item.name}`

const visibleStateKeyOf = (node: TreeNode) =>
  `${node.role}\u0000${node.name}\u0000${node.states.filter(state => state !== 'focused').join(',')}`

/** Focus follows any click, so it says nothing of whether the page answered. */
const contentOf = (tree: readonly TreeNode[]) =>
  JSON.stringify(
    tree.map(({ node, role, name, states, value, secret, parent }) => [
      node,
      role,
      name,
      states.filter(state => state !== 'focused'),
      value,
      secret,
      parent,
    ]),
  )

export const sameTree = (before: readonly TreeNode[], after: readonly TreeNode[]): boolean =>
  contentOf(before) === contentOf(after)

const STATUS_ROLES: ReadonlySet<string> = new Set(['alert', 'status', 'StaticText', 'paragraph'])

export function textChangesBetween(
  before: readonly TreeNode[],
  after: readonly TreeNode[],
  limit = 4,
): readonly string[] {
  const prev = new Set(
    before
      .filter(node => !node.secret && node.name.trim().length > 0)
      .map(node => node.name.trim()),
  )
  const added: string[] = []
  const seen = new Set<string>()
  for (const node of after) {
    if (node.secret || OUTLINE_ROLES.has(node.role) || !STATUS_ROLES.has(node.role)) continue
    const text = clipped(node.name, 90)
    if (text.length < 3 || prev.has(node.name.trim()) || seen.has(text)) continue
    seen.add(text)
    added.push(text)
    if (added.length >= limit) break
  }
  return added
}

export function changesBetween(
  before: readonly TreeNode[],
  after: readonly TreeNode[],
  ref: RefFor,
  budget: number,
) {
  const beforeListed = listed(contextualizeCalendarDays(before))
  const afterPrioritized = prioritized(after)
  const had = new Set(beforeListed.map(node => keyOf(node)))
  const hadState = new Set(beforeListed.map(node => visibleStateKeyOf(node)))
  const has = new Set(afterPrioritized.map(node => keyOf(node)))
  const newlyMounted = afterPrioritized.filter(node => !had.has(keyOf(node)))
  const stateChanged = afterPrioritized.filter(
    node => had.has(keyOf(node)) && !hadState.has(visibleStateKeyOf(node)),
  )
  const appeared = within(
    [...newlyMounted, ...stateChanged].map(node => itemOf(node, ref)),
    budget,
  )
  return { appeared: appeared.items, gone: [...had].filter(key => !has.has(key)).length }
}

const URL_CHARS = 240

function valueOf(node: TreeNode): string {
  if (node.value === null || node.value === '') return ''
  const limit = node.role === 'link' ? URL_CHARS : NAME_CHARS
  return ` value="${node.secret ? PASSWORD_MASK : clipped(node.value, limit)}"`
}

export type OutlineOperator = Readonly<{
  outline(
    tree: readonly TreeNode[],
    ref: RefFor,
    budget: number,
  ): { items: OutlineItem[]; more: number }
  matches(
    tree: readonly TreeNode[],
    query: string,
    role: string | null,
    ref: RefFor,
    budget: number,
  ): { items: OutlineItem[]; more: number }
  changes(
    before: readonly TreeNode[],
    after: readonly TreeNode[],
    ref: RefFor,
    budget: number,
  ): { appeared: OutlineItem[]; gone: number }
}>

export const TS_OUTLINE_OPERATOR: OutlineOperator = {
  outline: outlineOf,
  matches: matchesFor,
  changes: changesBetween,
}

let activeOperator: OutlineOperator = TS_OUTLINE_OPERATOR
export function setOutlineOperator(operator: OutlineOperator): () => void {
  const previous = activeOperator
  activeOperator = operator
  return () => {
    activeOperator = previous
  }
}
export const currentOutlineOperator = (): OutlineOperator => activeOperator

/** Indented tree skipping empty wrappers; adds ref= on clickable controls when ref is given. */
export function structureOf(tree: readonly TreeNode[], scope: NodeId | null, ref?: RefFor): string {
  const byNode = new Map(tree.map(node => [node.node, node]))
  const meaningful = (node: TreeNode) =>
    node.role !== 'InlineTextBox' &&
    (node.node === scope ||
      OUTLINE_ROLES.has(node.role) ||
      node.name.trim().length > 0 ||
      (node.value !== null && node.value !== '') ||
      node.states.length > 0)
  const under = (node: TreeNode) => {
    if (scope === null || node.node === scope) return true
    for (let at = node.parent; at !== null && at !== undefined; at = byNode.get(at)?.parent ?? null)
      if (at === scope) return true
    return false
  }
  const depthOf = (node: TreeNode) => {
    if (scope !== null && node.node === scope) return 0
    let depth = 0
    for (let at = node.parent; at !== null && at !== undefined;) {
      const parent = byNode.get(at)
      if (parent === undefined) break
      if (meaningful(parent)) depth += 1
      if (scope !== null && parent.node === scope) break
      at = parent.parent
    }
    return depth
  }
  const clickableInStructure = (node: TreeNode) =>
    OUTLINE_ROLES.has(node.role) ||
    (node.role !== 'RootWebArea' &&
      node.role !== 'paragraph' &&
      node.role !== 'main' &&
      node.role !== 'navigation' &&
      node.role !== 'complementary' &&
      node.role !== 'banner' &&
      node.role !== 'contentinfo' &&
      node.name.trim().length > 0)
  return tree
    .filter(node => under(node) && meaningful(node))
    .map(node => {
      const states = node.states.length === 0 ? '' : ` [${node.states.join(', ')}]`
      const tag = ref !== undefined && clickableInStructure(node) ? ` ref=${ref(node.node)}` : ''
      return `${'  '.repeat(depthOf(node))}${node.role} "${clipped(node.name, NAME_CHARS)}"${valueOf(node)}${states}${tag}`
    })
    .join('\n')
}
