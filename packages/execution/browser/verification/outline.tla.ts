import type { TreeNode } from '../src/backend.ts'
import {
  changesBetween,
  matchesFor,
  outlineOf,
  sameTree,
  textChangesBetween,
} from '../src/observe.ts'

const node = (id: number, role: string, name: string, extra: Partial<TreeNode> = {}): TreeNode => ({
  node: id,
  role,
  name,
  states: [],
  value: null,
  secret: false,
  parent: null,
  ...extra,
})

const ref = (id: number) => `tab~1~${String(id)}`

function utf8Bytes(text: string): number {
  let bytes = 0
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at)
    if (code < 0x80) bytes += 1
    else if (code < 0x800) bytes += 2
    else bytes += 3
  }
  return bytes
}

let bad = false
let steps = 0

export const doOutline = (size: 1 | 2 | 3 | 4, budget: number) => {
  if (steps >= 5 || budget < 0) return
  steps += 1
  const tree: TreeNode[] = [
    node(1, 'button', 'Save'),
    node(2, 'link', 'Details'),
    node(3, 'textbox', 'Search'),
    node(4, 'heading', 'Title'),
  ].slice(0, size)
  if (tree.length !== size) return
  const outlined = outlineOf(tree, ref, budget)
  const bytes = utf8Bytes(JSON.stringify(outlined.items))
  if (budget >= 2 && bytes > budget) bad = true
  if (outlined.items.length + outlined.more !== size) bad = true
}

export const doChanges = (changed: 0 | 1 | 2) => {
  if (steps >= 5) return
  steps += 1
  const before: TreeNode[] = [node(1, 'button', 'Save'), node(2, 'StaticText', 'Idle')]
  const after: TreeNode[] =
    changed === 0
      ? [node(1, 'button', 'Save'), node(2, 'StaticText', 'Idle')]
      : changed === 1
        ? [node(1, 'button', 'Save'), node(2, 'StaticText', 'Done')]
        : [node(1, 'button', 'Submit'), node(2, 'StaticText', 'Idle')]
  const same = sameTree(before, after)
  const changes = changesBetween(before, after, ref, 200)
  const texts = textChangesBetween(before, after)
  if (changed === 0 && (!same || changes.appeared.length > 0 || changes.gone > 0)) bad = true
  if (changed === 1 && (same || texts.length === 0)) bad = true
  if (changed === 2 && (same || changes.appeared.length === 0 || changes.gone === 0)) bad = true
  if (texts.length > 4) bad = true
}

export const doFind = (query: 'save' | 'missing') => {
  if (steps >= 5) return
  steps += 1
  const found = matchesFor([node(1, 'button', 'Save')], query, null, ref, 200)
  if (query === 'save' && found.items.length !== 1) bad = true
  if (query === 'missing' && found.items.length !== 0) bad = true
}

export const invOutlineBudgetAndDiffConsistency = () => !bad
