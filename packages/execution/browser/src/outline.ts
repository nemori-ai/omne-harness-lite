import {
  isSignInSubmit,
  PASSWORD_MASK,
  signInFieldOf,
  type ElementRef,
  type OutlineItem,
  type SignInFieldName,
} from '@omne-harness/execution-environment-contract'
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

function valueOf(node: TreeNode): string {
  if (node.value === null || node.value === '') return ''
  const limit = node.role === 'link' ? URL_CHARS : NAME_CHARS
  return ` value="${node.secret ? PASSWORD_MASK : clipped(node.value, limit)}"`
}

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

export type { ElementRef, OutlineItem }
