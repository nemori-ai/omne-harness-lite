import {
  isSignInSubmit,
  PASSWORD_MASK,
  signInFieldOf,
  type ElementRef,
  type OutlineItem,
  type SignInFieldName,
} from '@omne-harness/execution-environment-contract'
import type { NodeId, TreeNode } from './backend.ts'

/** The roles an outline lists: what an agent acts on, and the headings that say where it is. */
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
])
const NAME_CHARS = 80
const encoder = new TextEncoder()
const bytesOf = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength
const clipped = (text: string, chars: number) => {
  const points = [...text.replace(/\s+/g, ' ').trim()]
  return points.length <= chars ? points.join('') : `${points.slice(0, chars - 1).join('')}…`
}

export type RefFor = (node: NodeId) => ElementRef

/** The first input of each kind a sign-in form has, in the order of the page; none when it has no such input. */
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

export function outlineOf(tree: readonly TreeNode[], ref: RefFor, budget: number) {
  return within(
    listed(tree).map(node => itemOf(node, ref)),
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
  const wanted = query.trim().toLowerCase()
  const found = tree.filter(
    node =>
      (role === null || node.role === role) &&
      node.role !== 'none' &&
      node.name.toLowerCase().includes(wanted),
  )
  return within(
    found.map(node => itemOf(node, ref)),
    budget,
  )
}

const keyOf = (item: Pick<OutlineItem, 'role' | 'name'>) => `${item.role}\u0000${item.name}`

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

export function changesBetween(
  before: readonly TreeNode[],
  after: readonly TreeNode[],
  ref: RefFor,
  budget: number,
) {
  const had = new Set(listed(before).map(node => keyOf(node)))
  const has = new Set(listed(after).map(node => keyOf(node)))
  const appeared = within(
    listed(after)
      .filter(node => !had.has(keyOf(node)))
      .map(node => itemOf(node, ref)),
    budget,
  )
  return { appeared: appeared.items, gone: [...had].filter(key => !has.has(key)).length }
}

function valueOf(node: TreeNode): string {
  if (node.value === null || node.value === '') return ''
  return ` value="${node.secret ? PASSWORD_MASK : clipped(node.value, NAME_CHARS)}"`
}

/** The tree as indented lines; under a scope, only that node and what lies under it. */
export function structureOf(tree: readonly TreeNode[], scope: NodeId | null): string {
  const parentOf = new Map(tree.map(node => [node.node, node.parent]))
  const ancestors = (from: NodeId | null) => {
    let depth = 0
    for (let at = from; at !== null && at !== undefined; at = parentOf.get(at) ?? null) depth += 1
    return depth
  }
  const base = scope === null ? 0 : ancestors(parentOf.get(scope) ?? null)
  const depthOf = (node: TreeNode) => ancestors(node.parent) - base
  const under = (node: TreeNode) => {
    if (scope === null || node.node === scope) return true
    for (let at = node.parent; at !== null && at !== undefined; at = parentOf.get(at) ?? null)
      if (at === scope) return true
    return false
  }
  return tree
    .filter(under)
    .map(node => {
      const states = node.states.length === 0 ? '' : ` [${node.states.join(', ')}]`
      return `${'  '.repeat(depthOf(node))}${node.role} "${clipped(node.name, NAME_CHARS)}"${valueOf(node)}${states}`
    })
    .join('\n')
}
