import type { ElementRef, OutlineItem } from '@omne-harness/execution-environment-contract'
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
export const NAME_CHARS = 80
/** UTF-8 bytes of a string without a host text encoder, so the outline budget reads the same everywhere. */
export function utf8Bytes(text: string): number {
  let bytes = 0
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else if (code >= 0xd800 && code <= 0xdbff && at + 1 < text.length) {
      const next = text.charCodeAt(at + 1)
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4
        at += 1
      } else bytes += 3
    } else bytes += 3
  }
  return bytes
}
const bytesOf = (value: unknown) => utf8Bytes(JSON.stringify(value))
export const clipped = (text: string, chars: number) => {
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

type OutlineBucket = 'forms' | 'primary' | 'links' | 'chrome' | 'unnamed'

const ALLOW_UNNAMED_ROLES: ReadonlySet<string> = new Set(['textbox', 'searchbox', 'combobox'])

function bucketOf(
  node: TreeNode,
  hoistForms: boolean,
  byNode: ReadonlyMap<NodeId, TreeNode>,
  chromeCache: Map<NodeId, boolean>,
): OutlineBucket {
  if (node.name.trim().length === 0 && !ALLOW_UNNAMED_ROLES.has(node.role)) return 'unnamed'
  if (node.role === 'link' && isUnderChrome(node, byNode, chromeCache)) return 'chrome'
  if (hoistForms && FORM_CONTROL_ROLES.has(node.role)) return 'forms'
  if (hoistForms && node.role === 'link') return 'links'
  return 'primary'
}

function prioritized(tree: readonly TreeNode[]): readonly TreeNode[] {
  const contextual = contextualizeCalendarDays(tree)
  const nodes = listed(contextual)
  const byNode = new Map(contextual.map(node => [node.node, node]))
  const chromeCache = new Map<NodeId, boolean>()
  const hoistForms = nodes.filter(node => node.role === 'link').length > 12
  const buckets: Record<OutlineBucket, TreeNode[]> = {
    forms: [],
    primary: [],
    links: [],
    chrome: [],
    unnamed: [],
  }
  for (const node of nodes) {
    buckets[bucketOf(node, hoistForms, byNode, chromeCache)].push(node)
  }
  return [
    ...buckets.forms,
    ...buckets.primary,
    ...buckets.links,
    ...buckets.chrome,
    ...buckets.unnamed,
  ]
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

function haystackOf(node: TreeNode): string {
  const val = node.secret || node.value === null ? '' : ` ${node.value}`
  return `${node.name}${val}`.toLowerCase().replace(/\s+/g, ' ')
}

function matchTierOf(
  node: TreeNode,
  normalized: string,
  tokens: readonly string[],
): 'exact' | 'multi' | 'partial' | null {
  const hay = haystackOf(node)
  if (hay.includes(normalized)) return 'exact'
  if (tokens.length <= 1) return null
  if (tokens.every(token => hay.includes(token))) return 'multi'
  if (!OUTLINE_ROLES.has(node.role)) return null
  const hits = tokens.filter(token => token.length >= 2 && hay.includes(token)).length
  return hits >= Math.ceil(tokens.length * 0.6) ? 'partial' : null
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
  const tiers: Record<'exact' | 'multi' | 'partial', TreeNode[]> = {
    exact: [],
    multi: [],
    partial: [],
  }
  for (const node of contextual) {
    if ((role !== null && node.role !== role) || node.role === 'none') continue
    const tier = matchTierOf(node, normalized, tokens)
    if (tier !== null) tiers[tier].push(node)
  }
  const combined =
    tiers.exact.length + tiers.multi.length > 0 ? [...tiers.exact, ...tiers.multi] : tiers.partial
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
