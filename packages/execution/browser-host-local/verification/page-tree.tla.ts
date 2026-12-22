import { treeOf } from '../src/page.ts'

let bad = false
let steps = 0

export const doTree = (variant: 0 | 1 | 2 | 3) => {
  if (steps >= 5) return
  steps += 1
  const nodes =
    variant === 0
      ? [
          {
            nodeId: '1',
            role: { value: 'RootWebArea' },
            name: { value: 'doc' },
            backendDOMNodeId: 1,
          },
          {
            nodeId: '2',
            parentId: '1',
            role: { value: 'textbox' },
            name: { value: 'Password' },
            backendDOMNodeId: 2,
          },
          {
            nodeId: '3',
            parentId: '2',
            role: { value: 'StaticText' },
            name: { value: 'hint' },
            backendDOMNodeId: 3,
          },
        ]
      : variant === 1
        ? [
            {
              nodeId: '1',
              role: { value: 'RootWebArea' },
              name: { value: 'doc' },
              backendDOMNodeId: 1,
            },
            {
              nodeId: '2',
              parentId: '1',
              ignored: true,
              role: { value: 'generic' },
              name: { value: '' },
              backendDOMNodeId: 2,
            },
            {
              nodeId: '3',
              parentId: '2',
              role: { value: 'button' },
              name: { value: 'Save' },
              backendDOMNodeId: 3,
            },
          ]
        : variant === 2
          ? [
              {
                nodeId: '1',
                role: { value: 'RootWebArea' },
                name: { value: 'doc' },
                backendDOMNodeId: 1,
              },
              {
                nodeId: '2',
                parentId: '1',
                role: { value: 'link' },
                name: { value: 'bad' },
                properties: [{ name: 'url', value: { value: 'javascript:alert(1)' } }],
                backendDOMNodeId: 2,
              },
            ]
          : [
              {
                nodeId: '1',
                role: { value: 'RootWebArea' },
                name: { value: 'doc' },
                backendDOMNodeId: 1,
              },
              {
                nodeId: '2',
                parentId: '1',
                role: { value: 'textbox' },
                name: { value: 'Note' },
                value: { value: '••••' },
                backendDOMNodeId: 2,
              },
            ]
  const tree = treeOf(nodes as never, variant === 0 ? new Set([2]) : new Set())
  if (variant === 0) {
    if (!tree.some(node => node.node === 2 && node.secret)) bad = true
    if (tree.some(node => node.node === 3 && node.parent !== 2)) bad = true
  }
  if (variant === 1) {
    if (tree.some(node => node.node === 2)) bad = true
    if (!tree.some(node => node.node === 3 && node.parent === 1)) bad = true
  }
  if (variant === 2) {
    const link = tree.find(node => node.node === 2)
    if (link === undefined || link.value !== null) bad = true
  }
  if (variant === 3) {
    const note = tree.find(node => node.node === 2)
    if (note === undefined || !note.secret) bad = true
  }
  const seen = new Set<number>()
  for (const node of tree) {
    if (seen.has(node.node)) bad = true
    seen.add(node.node)
    if (node.parent !== null && !tree.some(parent => parent.node === node.parent)) bad = true
  }
}

export const invTreeMasksSecretsAndKeepsParents = () => !bad
