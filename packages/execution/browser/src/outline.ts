import {
  isSignInSubmit,
  PASSWORD_MASK,
  signInFieldOf,
  type ElementRef,
  type OutlineItem,
  type ReadNode,
  type SignInFieldName,
} from '@omne-harness/browser-contract'
import type { NodeId, TreeNode } from './backend.ts'
import { clipped, NAME_CHARS, OUTLINE_ROLES, type RefFor } from './observe.ts'

export {
  changesBetween,
  clipped,
  itemOf,
  matchesFor,
  NAME_CHARS,
  OUTLINE_ROLES,
  outlineOf,
  sameTree,
  textChangesBetween,
  utf8Bytes,
  type RefFor,
} from './observe.ts'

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

const URL_CHARS = 240

/** The nodes of a structure read, in the order their lines are rendered; scope keeps it and what lies under it. */
export function structureNodesOf(
  tree: readonly TreeNode[],
  scope: NodeId | null,
  ref?: RefFor,
): readonly ReadNode[] {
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
    .map(node => ({
      ref: ref !== undefined && clickableInStructure(node) ? ref(node.node) : null,
      role: node.role,
      name: clipped(node.name, NAME_CHARS),
      value:
        node.value === null || node.value === ''
          ? null
          : node.secret
            ? PASSWORD_MASK
            : clipped(node.value, node.role === 'link' ? URL_CHARS : NAME_CHARS),
      states: node.states,
      depth: depthOf(node),
    }))
}

/** One line of a structure read, as its node renders it. */
export function renderStructureLine(node: ReadNode): string {
  const value = node.value === null ? '' : ` value="${node.value}"`
  const states = node.states.length === 0 ? '' : ` [${node.states.join(', ')}]`
  const tag = node.ref === null ? '' : ` ref=${node.ref}`
  return `${'  '.repeat(node.depth)}${node.role} "${node.name}"${value}${states}${tag}`
}

/** The text of a structure read, rendered from its nodes. */
export function renderStructure(nodes: readonly ReadNode[]): string {
  return nodes.map(renderStructureLine).join('\n')
}

/** The nodes whose rendered lines intersect the characters [start, end) of the whole structure. */
export function structureNodesIn(
  nodes: readonly ReadNode[],
  start: number,
  end: number,
): readonly ReadNode[] {
  const picked: ReadNode[] = []
  let offset = 0
  for (const node of nodes) {
    const length = renderStructureLine(node).length
    if (offset < end && offset + length > start) picked.push(node)
    offset += length + 1
  }
  return picked
}

/** Indented tree skipping empty wrappers; adds ref= on clickable controls when ref is given. */
export function structureOf(tree: readonly TreeNode[], scope: NodeId | null, ref?: RefFor): string {
  return renderStructure(structureNodesOf(tree, scope, ref))
}

export type { ElementRef, OutlineItem }
