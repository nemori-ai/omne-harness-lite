import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { PASSWORD_MASK } from '@omne-harness/browser-contract'
import {
  changesBetween,
  DEFAULT_BROWSER_POLICY,
  matchesFor,
  outlineOf,
  sameTree,
  renderStructure,
  structureNodesOf,
  structureOf,
  type TreeNode,
} from '@omne-harness/browser'
import { renderStructureLine, structureNodesIn } from '../src/outline.ts'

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
  it('outlines within 3.5 KB and says how much it left out', () => {
    const outline = outlineOf(tree, ref, DEFAULT_BROWSER_POLICY.outlineBytes)
    expect(bytes(outline)).toBeLessThanOrEqual(3500)
    expect(outline.more).toBeGreaterThan(0)
  })
  it('would be far past the budget as the whole structure, or as the outline without a budget', () => {
    expect(bytes(structureOf(tree, null))).toBeGreaterThan(5 * 1500)
    expect(bytes(outlineOf(tree, ref, Number.MAX_SAFE_INTEGER))).toBeGreaterThan(3500)
  })
  it('keeps a typical change within 1.5 KB', () => {
    const dialog = [
      node('dialog', 'Saved'),
      node('button', 'Close'),
      node('heading', 'Your changes are saved'),
    ]
    const after = [...tree.filter((_, i) => i !== 3), ...dialog]
    const change = changesBetween(tree, after, ref, DEFAULT_BROWSER_POLICY.changeBytes)
    expect(bytes(change)).toBeLessThanOrEqual(1500)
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

it('outlines what an agent acts on and the headings that say where it is, and nothing else', () => {
  const listed = [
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
  ]
  const tree = [...listed, 'paragraph', 'generic', 'img', 'list', 'listitem', 'none'].map(role =>
    node(role, `a ${role}`),
  )
  expect(outlineOf(tree, ref, 1_000_000).items.map(item => item.role)).toEqual(listed)
})

it('shows a name on one line, trimmed, and cut to eighty characters with an ellipsis', () => {
  const eighty = 'x'.repeat(80)
  const tree = [
    node('button', '  Save\n\tnow  '),
    node('button', eighty),
    node('button', `${eighty}y`),
    node('button', '😀'.repeat(81)),
  ]
  expect(outlineOf(tree, ref, 1_000_000).items.map(item => item.name)).toEqual([
    'Save now',
    eighty,
    `${'x'.repeat(79)}…`,
    `${'😀'.repeat(79)}…`,
  ])
})

it('keeps the items whose list fits the budget in bytes, and counts the ones left out', () => {
  const tree = ['One', 'Two', 'Three'].map(name => node('button', name))
  const whole = outlineOf(tree, ref, 1_000_000).items
  const exact = bytes(whole)
  expect(outlineOf(tree, ref, exact)).toEqual({ items: whole, more: 0 })
  expect(outlineOf(tree, ref, exact - 1)).toEqual({ items: whole.slice(0, 2), more: 1 })
  expect(outlineOf(tree, ref, 1)).toEqual({ items: [], more: 3 })
})

it('finds by part of the name whatever its case and the spaces around the query, within a role', () => {
  const tree = [
    node('button', 'Save draft'),
    node('link', 'Save as PDF'),
    node('none', 'Save layout'),
    node('paragraph', 'Saved items are kept'),
    node('button', 'Cancel'),
  ]
  const names = (query: string, role: string | null) =>
    matchesFor(tree, query, role, ref, 1_000_000).items.map(item => item.name)
  expect(names('  save ', null)).toEqual(['Save draft', 'Save as PDF', 'Saved items are kept'])
  expect(names('SAVE', 'link')).toEqual(['Save as PDF'])
})

it('counts what is gone by role and name', () => {
  const before = [node('button', 'Save'), node('link', 'Help'), node('paragraph', 'Text')]
  const after = [node('button', 'Save'), node('dialog', 'Saved')]
  const change = changesBetween(before, after, ref, 1_000_000)
  expect(change.appeared.map(item => item.name)).toEqual(['Saved'])
  expect(change.gone).toBe(1)
})

it('reads a field with no value as having none, and a password that holds one as masked', () => {
  const tree = [
    node('textbox', 'Name', { value: '' }),
    node('textbox', 'Code', { secret: true, value: SECRET }),
  ]
  const [name, code] = structureOf(tree, null).split('\n')
  expect(name).toBe('textbox "Name"')
  expect(code).toMatch(/^textbox "Code" value="[^"]+"$/u)
  expect(code).not.toContain(SECRET)
})

it('indents each node by its depth under the scope, and lists its states', () => {
  const root = node('dialog', 'Settings')
  const group = node('group', 'Notifications', { parent: root.node })
  const box = node('checkbox', 'Email', { parent: group.node, states: ['checked', 'disabled'] })
  const close = node('button', 'Close', { parent: root.node })
  const outside = node('button', 'Elsewhere')
  const tree = [root, group, box, close, outside]
  expect(structureOf(tree, null)).toBe(
    [
      'dialog "Settings"',
      '  group "Notifications"',
      '    checkbox "Email" [checked, disabled]',
      '  button "Close"',
      'button "Elsewhere"',
    ].join('\n'),
  )
  expect(structureOf(tree, group.node)).toBe(
    ['group "Notifications"', '  checkbox "Email" [checked, disabled]'].join('\n'),
  )
  expect(structureOf(tree, root.node)).toBe(
    [
      'dialog "Settings"',
      '  group "Notifications"',
      '    checkbox "Email" [checked, disabled]',
      '  button "Close"',
    ].join('\n'),
  )
})

describe('whether a page answered an act', () => {
  const page = [
    node('button', 'Save', { node: 1 }),
    node('StaticText', 'Edit your profile.', { node: 2 }),
    node('textbox', 'Name', { node: 3, value: 'Ada' }),
  ]
  const changed = (index: number, extra: Partial<TreeNode>) =>
    page.map((each, at) => (at === index ? { ...each, ...extra } : each))

  it('takes a tree that differs only in where the focus is as the same page', () => {
    expect(sameTree(page, changed(0, { states: ['focused'] }))).toBe(true)
  })

  it('takes a new text, a new value, a new state or a node more as an answer', () => {
    expect(sameTree(page, changed(1, { name: 'Saved.' }))).toBe(false)
    expect(sameTree(page, changed(2, { value: 'Ada L' }))).toBe(false)
    expect(sameTree(page, changed(0, { states: ['disabled'] }))).toBe(false)
    expect(sameTree(page, [...page, node('StaticText', 'Saved.', { node: 4 })])).toBe(false)
  })

  it('hoists form inputs ahead of bulk link lists and contextualizes calendar day buttons', () => {
    const bulkLinks = Array.from({ length: 15 }, (_, i) => node('link', `City ${String(i)}`))
    const tree = [
      ...bulkLinks,
      node('combobox', 'Where from?'),
      node('textbox', 'Departure'),
      node('StaticText', 'Jul 2024'),
      node('StaticText', 'Mon'),
      node('button', '18'),
      node('StaticText', 'Aug 2024'),
      node('button', '18'),
    ]
    const outlined = outlineOf(tree, ref, 3200).items.map(i => `${i.role}:${i.name}`)
    expect(outlined.slice(0, 4)).toEqual([
      'combobox:Where from?',
      'textbox:Departure',
      'button:18 (Jul 2024)',
      'button:18 (Aug 2024)',
    ])
    const foundAug = matchesFor(tree, '18 Aug 2024', 'button', ref, 3200).items
    expect(foundAug[0]?.name).toBe('18 (Aug 2024)')
  })

  it('preserves full link URLs up to 240 chars in structureOf without bloating outlineOf', () => {
    const longHref =
      'https://shop.example.com/collections/handmade-jewelry/products/crystal-rose-sterling-silver-ring-2026?variant=9988776655'
    const tree = [node('link', 'Crystal Rose Ring', { node: 9, value: longHref })]
    const outlined = outlineOf(tree, ref, 3200).items
    expect(outlined).toEqual([{ ref: ref(9), role: 'link', name: 'Crystal Rose Ring', states: [] }])
    const structure = structureOf(tree, null, ref)
    expect(structure).toContain(`value="${longHref}"`)
    expect(
      matchesFor(tree, 'crystal-rose-sterling-silver-ring', 'link', ref, 3200).items,
    ).toHaveLength(1)
  })
})

describe('structure nodes and their text', () => {
  it('renders the text of a structure from the same nodes, with the same refs and masked passwords', () => {
    const tree = PAGES['form'] ?? []
    const nodes = structureNodesOf(tree, null, ref)
    const text = renderStructure(nodes)
    expect(text).toBe(structureOf(tree, null, ref))
    const lines = text.split('\n')
    expect(nodes).toHaveLength(lines.length)
    const password = nodes.find(each => each.name === 'Password')
    expect(password?.value).toBe(PASSWORD_MASK)
    expect(password?.role).toBe('textbox')
    expect(JSON.stringify(nodes)).not.toContain(SECRET)
    expect(text).not.toContain(SECRET)
    nodes.forEach((each, index) => {
      const line = lines[index] ?? ''
      expect(line.startsWith(`${'  '.repeat(each.depth)}${each.role} `)).toBe(true)
      expect(line.includes(' ref=')).toBe(each.ref !== null)
      if (each.ref !== null) expect(line.endsWith(` ref=${each.ref}`)).toBe(true)
      if (each.states.length > 0) expect(line).toContain(`[${each.states.join(', ')}]`)
      expect(line.includes(' value="')).toBe(each.value !== null)
    })
    const paragraph = nodes.find(each => each.role === 'paragraph')
    expect(paragraph?.ref).toBeNull()
  })

  it('keeps a scope as the root node at depth zero and drops what lies outside it', () => {
    const root = node('dialog', 'Confirm')
    const inner = node('button', 'Yes', { parent: root.node })
    const outside = node('button', 'Elsewhere')
    const nodes = structureNodesOf([root, inner, outside], root.node, ref)
    expect(nodes.map(each => [each.role, each.name, each.depth])).toEqual([
      ['dialog', 'Confirm', 0],
      ['button', 'Yes', 1],
    ])
    expect(renderStructure(nodes)).toBe(structureOf([root, inner, outside], root.node, ref))
  })

  it('renders every generated tree from its nodes and never shows a secret value (property)', () => {
    const ROLES = [
      'heading',
      'paragraph',
      'button',
      'link',
      'textbox',
      'checkbox',
      'dialog',
      'InlineTextBox',
      'RootWebArea',
      'main',
    ] as const
    const spec = fc.record({
      role: fc.constantFrom(...ROLES),
      name: fc.oneof(fc.string({ maxLength: 20 }), fc.string({ minLength: 81, maxLength: 120 })),
      value: fc.option(
        fc.oneof(fc.string({ maxLength: 20 }), fc.string({ minLength: 81, maxLength: 260 })),
        { nil: null },
      ),
      secret: fc.boolean(),
      states: fc.uniqueArray(fc.constantFrom('checked', 'disabled', 'expanded'), { maxLength: 2 }),
      parentIndex: fc.option(fc.integer({ min: 0, max: 9 }), { nil: null }),
    })
    const distinct = new Set<string>()
    fc.assert(
      fc.property(
        fc.array(spec, { maxLength: 10 }),
        fc.option(fc.integer({ min: 0, max: 9 }), { nil: null }),
        (specs, scopeIndex) => {
          const made = specs.map((each, index) => ({ ...each, id: index + 1 }))
          const tree: TreeNode[] = made.map((each, index) => ({
            node: each.id,
            role: each.role,
            name: each.name,
            states: each.states,
            value: each.value,
            secret: each.secret,
            parent:
              each.parentIndex === null || each.parentIndex >= index
                ? null
                : (made[each.parentIndex]?.id ?? null),
          }))
          const scope =
            scopeIndex !== null && scopeIndex < made.length ? (made[scopeIndex]?.id ?? null) : null
          const nodes = structureNodesOf(tree, scope, ref)
          const text = renderStructure(nodes)
          expect(text).toBe(structureOf(tree, scope, ref))
          const lines = nodes.length === 0 ? [] : text.split('\n')
          expect(lines).toHaveLength(nodes.length)
          const shown = new Set(tree.filter(each => !each.secret).map(each => each.value))
          for (const node of tree)
            if (
              node.secret &&
              node.value !== null &&
              node.value !== '' &&
              node.value !== PASSWORD_MASK &&
              !shown.has(node.value)
            )
              expect(text).not.toContain(`value="${node.value}"`)
          nodes.forEach((each, index) => {
            const line = lines[index] ?? ''
            const value = each.value === null ? '' : ` value="${each.value}"`
            const states = each.states.length === 0 ? '' : ` [${each.states.join(', ')}]`
            const tag = each.ref === null ? '' : ` ref=${each.ref}`
            expect(line).toBe(
              `${'  '.repeat(each.depth)}${each.role} "${each.name}"${value}${states}${tag}`,
            )
          })
          distinct.add(JSON.stringify(nodes))
        },
      ),
      { numRuns: 300, seed: 0x2222 },
    )
    console.log(`[browser.structure-nodes property] distinct=${distinct.size}`)
    expect(distinct.size).toBeGreaterThanOrEqual(200)
  })

  it('clips a non-link value to the name length and keeps a link value up to the URL length', () => {
    const long = 'x'.repeat(100)
    const tree = [node('textbox', 'Field', { value: long }), node('link', 'Link', { value: long })]
    const nodes = structureNodesOf(tree, null, ref)
    expect(nodes[0]?.value).toBe(`${'x'.repeat(79)}…`)
    expect(nodes[1]?.value).toBe(long)
  })

  it('gives no node whose line begins exactly at the end of the read', () => {
    const tree = [node('button', 'One'), node('button', 'Two')]
    const nodes = structureNodesOf(tree, null, ref)
    const first = renderStructureLine(nodes[0]!).length
    expect(structureNodesIn(nodes, 0, first + 1).map(each => each.name)).toEqual(['One'])
  })
})
