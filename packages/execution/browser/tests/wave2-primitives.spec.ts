import { describe, expect, it } from 'vitest'
import {
  createBrowserInstance,
  currentBrowserDecisionOracle,
  DEFAULT_BROWSER_POLICY,
  matchesFor,
  setBrowserDecisionOracle,
  textChangesBetween,
  type TreeNode,
} from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  NO_SECRETS,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

describe('wave 2 browser primitives and decision oracle port', () => {
  it('supports hover and scroll steps cleanly through BrowserInstance.act', async () => {
    const fake = createFakeBrowserBackend()
    const instance = createBrowserInstance({
      tenantIdentity: NO_TENANT_IDENTITY,
      backend: fake.backend,
      lease: fake.lease,
      policy: DEFAULT_BROWSER_POLICY,
      clock: () => '2026-12-20T00:00:00.000Z',
      incarnation: 'w2test',
      secrets: NO_SECRETS,
    })
    const opened = await instance.open('s1', {
      tab: null,
      destination: { url: `${FAKE_SITE_ORIGIN}/form` },
    })
    if (opened.kind !== 'done') throw new Error('open failed')
    const saveRef = opened.value.outline.find(i => i.name === 'Save')?.ref
    expect(saveRef).toBeTruthy()
    const acted = await instance.act('s1', {
      tab: opened.value.tab,
      steps: [
        { do: 'scroll', direction: 'down' },
        { do: 'hover', on: { by: 'ref', ref: saveRef! } },
      ],
    })
    expect(acted).toMatchObject({
      kind: 'done',
      value: {
        outcomes: [{ kind: 'done' }, { kind: 'done' }],
        unchanged: false,
      },
    })
    await instance.stop()
  })

  it('invokes optional BrowserDecisionOracle rerank fallback when lexical find returns 0 matches', async () => {
    const fake = createFakeBrowserBackend()
    const instance = createBrowserInstance({
      tenantIdentity: NO_TENANT_IDENTITY,
      backend: fake.backend,
      lease: fake.lease,
      policy: DEFAULT_BROWSER_POLICY,
      clock: () => '2026-12-20T00:00:00.000Z',
      incarnation: 'w2oracle',
      secrets: NO_SECRETS,
    })
    const opened = await instance.open('s1', {
      tab: null,
      destination: { url: `${FAKE_SITE_ORIGIN}/form` },
    })
    if (opened.kind !== 'done') throw new Error('open failed')
    const saveItem = opened.value.outline.find(i => i.name === 'Save')
    expect(saveItem).toBeTruthy()

    const restore = setBrowserDecisionOracle({
      async rerank({ candidates }) {
        const hit = candidates.find(c => c.name === 'Save')
        return hit === undefined ? null : [hit.ref]
      },
    })
    try {
      expect(currentBrowserDecisionOracle()).not.toBeNull()
      const found = await instance.find('s1', {
        tab: opened.value.tab,
        query: 'persist profile changes',
        role: null,
      })
      expect(found).toMatchObject({
        kind: 'done',
        value: { items: [{ ref: saveItem!.ref, name: 'Save' }] },
      })
    } finally {
      restore()
    }
    expect(currentBrowserDecisionOracle()).toBeNull()
    await instance.stop()
  })

  it('extracts non-secret status/text deltas and supports partial multi-token fuzzy find', () => {
    const before: TreeNode[] = [
      {
        node: 1,
        role: 'StaticText',
        name: 'Bag: 0 items',
        states: [],
        value: null,
        secret: false,
        parent: null,
      },
      {
        node: 2,
        role: 'button',
        name: 'Export Quarterly Tax PDF',
        states: [],
        value: null,
        secret: false,
        parent: null,
      },
    ]
    const after: TreeNode[] = [
      {
        node: 1,
        role: 'StaticText',
        name: 'Bag: 1 items · Total: $96',
        states: [],
        value: null,
        secret: false,
        parent: null,
      },
      {
        node: 2,
        role: 'button',
        name: 'Export Quarterly Tax PDF',
        states: [],
        value: null,
        secret: false,
        parent: null,
      },
      {
        node: 3,
        role: 'StaticText',
        name: 'secret-token-should-hide',
        states: [],
        value: null,
        secret: true,
        parent: null,
      },
    ]
    expect(textChangesBetween(before, after)).toEqual(['Bag: 1 items · Total: $96'])
    const found = matchesFor(after, 'export quarterly pdf report', null, n => `r~${n}`, 1000)
    expect(found.items.map(i => i.name)).toEqual(['Export Quarterly Tax PDF'])
  })

  it('surfaces discrete state transitions (checked/expanded/selected) of existing outline controls in changesBetween', async () => {
    const { changesBetween } = await import('@omne-harness/browser')
    const before: TreeNode[] = [
      {
        node: 10,
        role: 'checkbox',
        name: 'Select row 1',
        states: [],
        value: null,
        secret: false,
        parent: null,
      },
      {
        node: 11,
        role: 'textbox',
        name: 'Email',
        states: [],
        value: '',
        secret: false,
        parent: null,
      },
      {
        node: 12,
        role: 'button',
        name: 'Unchanged',
        states: [],
        value: null,
        secret: false,
        parent: null,
      },
    ]
    const after: TreeNode[] = [
      { ...before[0]!, states: ['checked'] },
      { ...before[1]!, value: 'ada@example.com' },
      { ...before[2]!, states: ['focused'] },
    ]
    const delta = changesBetween(before, after, n => `r~${n}`, 2000)
    expect(delta.appeared.map(i => ({ name: i.name, states: i.states }))).toEqual([
      { name: 'Select row 1', states: ['checked'] },
    ])
    expect(delta.gone).toBe(0)
  })
})
