import { describe, expect, it } from 'vitest'
import { PASSWORD_MASK } from '@omne-harness/execution-environment-contract'
import {
  changesBetween,
  DEFAULT_BROWSER_POLICY,
  matchesFor,
  outlineOf,
  structureOf,
  type TreeNode,
} from '@omne-harness/browser'

const SECRET = 'hunter2-fixture'
let next = 1
const node = (role: string, name: string, extra: Partial<TreeNode> = {}): TreeNode => ({
  node: next++,
  role,
  name,
  states: [],
  value: null,
  secret: false,
  parent: null,
  ...extra,
})
const words = (n: number, seed: string) =>
  Array.from({ length: n }, (_, i) => `${seed}${String(i)}`).join(' ')

/** Three kinds of page, about as large as the ones the design probe measured (36 to 75 KB of structure). */
const PAGES: Readonly<Record<string, readonly TreeNode[]>> = {
  article: [
    node('heading', 'How the river changed its course'),
    ...Array.from({ length: 40 }, (_, i) =>
      node('link', `Section ${String(i)} ${words(4, 'nav')}`),
    ),
    ...Array.from({ length: 220 }, (_, i) => node('paragraph', words(30, `p${String(i)}w`))),
    ...Array.from({ length: 12 }, (_, i) => node('heading', `Part ${String(i)} ${words(3, 'h')}`)),
    ...Array.from({ length: 6 }, (_, i) => node('button', `Share ${String(i)}`)),
  ],
  form: [
    node('heading', 'Account settings'),
    ...Array.from({ length: 50 }, (_, i) =>
      node('textbox', `Field ${String(i)} ${words(3, 'label')}`, { value: words(5, 'v') }),
    ),
    node('textbox', 'Password', { secret: true, value: SECRET }),
    node('textbox', 'Repeat password', { secret: true, value: SECRET }),
    ...Array.from({ length: 30 }, (_, i) =>
      node('checkbox', `Notify me about ${words(4, `topic${String(i)}`)}`, {
        states: i % 2 === 0 ? ['checked'] : [],
      }),
    ),
    ...Array.from({ length: 120 }, (_, i) => node('paragraph', words(20, `help${String(i)}`))),
    node('button', 'Save'),
    node('button', 'Cancel'),
  ],
  results: [
    node('searchbox', 'Search', { value: 'river course' }),
    ...Array.from({ length: 40 }, (_, i) =>
      node('link', `Result ${String(i)}: ${words(10, 'title')}`),
    ),
    ...Array.from({ length: 40 }, (_, i) => node('paragraph', words(35, `snippet${String(i)}`))),
    ...Array.from({ length: 40 }, (_, i) => node('button', `Save result ${String(i)}`)),
    ...Array.from({ length: 10 }, (_, i) => node('link', `Page ${String(i + 1)}`)),
  ],
}
const bytes = (value: unknown) =>
  new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value)).byteLength
const ref = (id: number) => `1.1~1~${String(id)}`

describe.each(Object.entries(PAGES))('the %s page', (_name, tree) => {
  it('outlines within 1.5 KB and says how much it left out', () => {
    const outline = outlineOf(tree, ref, DEFAULT_BROWSER_POLICY.outlineBytes)
    expect(bytes(outline)).toBeLessThanOrEqual(1500)
    expect(outline.more).toBeGreaterThan(0)
  })
  it('would be far past the budget as the whole structure, or as the outline without a budget', () => {
    expect(bytes(structureOf(tree, null))).toBeGreaterThan(5 * 1500)
    expect(bytes(outlineOf(tree, ref, Number.MAX_SAFE_INTEGER))).toBeGreaterThan(1500)
  })
  it('keeps a typical change within 600 bytes', () => {
    const dialog = [
      node('dialog', 'Saved'),
      node('button', 'Close'),
      node('heading', 'Your changes are saved'),
    ]
    const after = [...tree.filter((_, i) => i !== 3), ...dialog]
    const change = changesBetween(tree, after, ref, DEFAULT_BROWSER_POLICY.changeBytes)
    expect(bytes(change)).toBeLessThanOrEqual(600)
    expect(change.appeared.map(item => item.name)).toEqual([
      'Saved',
      'Close',
      'Your changes are saved',
    ])
  })
})

it('never shows the value of a password field', () => {
  const tree = PAGES['form'] ?? []
  const shown = [
    JSON.stringify(outlineOf(tree, ref, 1_000_000)),
    structureOf(tree, null),
    JSON.stringify(matchesFor(tree, 'password', null, ref, 1_000_000)),
    JSON.stringify(changesBetween([], tree, ref, 1_000_000)),
  ]
  for (const each of shown) expect(each).not.toContain(SECRET)
  expect(structureOf(tree, null)).toContain(`value="${PASSWORD_MASK}"`)
})

it('reads a scope as that node and what lies under it, indented', () => {
  const root = node('dialog', 'Confirm')
  const inner = node('button', 'Yes', { parent: root.node })
  const outside = node('button', 'Elsewhere')
  expect(structureOf([root, inner, outside], root.node)).toBe('dialog "Confirm"\n  button "Yes"')
})
