import { describe, expect, it } from 'vitest'
import {
  createBrowserInstance,
  DEFAULT_BROWSER_POLICY,
  type BrowserBackend,
  type BrowserDecisionOracle,
  type TreeNode,
} from '@omne-harness/browser'
import {
  createFakeBrowserBackend,
  FAKE_SITE_ORIGIN,
  NO_SECRETS,
  NO_TENANT_IDENTITY,
} from '@omne-harness/browser/testing'

type Asked = Parameters<NonNullable<BrowserDecisionOracle['rerank']>>[0]

const node = (id: number, role: string, name: string): TreeNode => ({
  node: id,
  role,
  name,
  states: [],
  value: null,
  secret: false,
  parent: null,
})

/** The fake backend whose pages all show the tree given. */
function showing(backend: BrowserBackend, tree: readonly TreeNode[]): BrowserBackend {
  return {
    async start(input) {
      const driver = await backend.start(input)
      if ('unavailable' in driver) return driver
      return new Proxy(driver, {
        get(target, prop) {
          if (prop !== 'open') {
            const value = Reflect.get(target, prop, target)
            return typeof value === 'function' ? value.bind(target) : value
          }
          return async (identity: string, gate: () => boolean) => {
            const page = await target.open(identity, gate)
            return new Proxy(page, {
              get(pageTarget, pageProp) {
                if (pageProp === 'tree') return async () => tree
                const value = Reflect.get(pageTarget, pageProp, pageTarget)
                return typeof value === 'function' ? value.bind(pageTarget) : value
              },
            })
          }
        },
      })
    },
  }
}

async function opened(
  tree: readonly TreeNode[],
  rerank: NonNullable<BrowserDecisionOracle['rerank']>,
) {
  const fake = createFakeBrowserBackend()
  const instance = createBrowserInstance({
    tenantIdentity: NO_TENANT_IDENTITY,
    backend: showing(fake.backend, tree),
    lease: fake.lease,
    policy: DEFAULT_BROWSER_POLICY,
    clock: () => '2026-12-20T00:00:00.000Z',
    incarnation: 'rerank',
    secrets: NO_SECRETS,
    decisions: { rerank },
  })
  const page = await instance.open('s1', {
    tab: null,
    destination: { url: `${FAKE_SITE_ORIGIN}/form` },
  })
  if (page.kind !== 'done') throw new Error(JSON.stringify(page))
  return { instance, tab: page.value.tab }
}

describe('the semantic rerank a browser instance asks for', () => {
  it('asks about at most 16 elements of the same role and name when acting on that name, for the best one', async () => {
    const asked: Asked[] = []
    const tree = Array.from({ length: 20 }, (_, i) => node(i + 1, 'button', 'Go'))
    const { instance, tab } = await opened(tree, async input => {
      asked.push(input)
      return null
    })
    const acted = await instance.act('s1', {
      tab,
      steps: [{ do: 'click', on: { by: 'name', role: 'button', name: 'Go' } }],
    })
    expect(acted.kind).toBe('done')
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ scope: 's1', query: 'button Go', role: 'button', limit: 1 })
    expect(asked[0]?.candidates).toHaveLength(16)
    await instance.stop()
  })

  it('asks about at most 32 elements of the page, for the best eight, when no name matches the words', async () => {
    const asked: Asked[] = []
    const tree = Array.from({ length: 40 }, (_, i) => node(i + 1, 'link', `page ${String(i)}`))
    const { instance, tab } = await opened(tree, async input => {
      asked.push(input)
      return null
    })
    expect(await instance.find('s1', { tab, query: 'zzz', role: null })).toMatchObject({
      kind: 'done',
      value: { items: [] },
    })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ scope: 's1', query: 'zzz', role: null, limit: 8 })
    expect(asked[0]?.candidates).toHaveLength(32)
    await instance.stop()
  })

  it('finds what the words match when the rerank fails', async () => {
    const tree = Array.from({ length: 4 }, (_, i) => node(i + 1, 'link', `page ${String(i)}`))
    let asked = 0
    const { instance, tab } = await opened(tree, async () => {
      asked += 1
      throw new Error('the decision model is away')
    })
    await expect(instance.find('s1', { tab, query: 'zzz', role: null })).resolves.toMatchObject({
      kind: 'done',
      value: { items: [] },
    })
    expect(asked).toBe(1)
    await instance.stop()
  })
})
