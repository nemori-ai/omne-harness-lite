import { expect, it } from 'vitest'

import { diagramConfig, themedMermaid } from '../src/prose/markdown-diagrams.ts'

function stubMermaid() {
  const configs: Record<string, unknown>[] = []
  let site: Record<string, unknown> = { theme: 'default' }
  const mermaid = {
    initialize(config: Record<string, unknown>) {
      configs.push(config)
      site = config
    },
    mermaidAPI: { getSiteConfig: () => site },
    parse: async () => true,
    render: async (id: string) => ({ svg: `<svg id="${id}"></svg>` }),
  }
  return { mermaid, configs }
}

it('draws diagrams in the neutral theme in light and the dark theme in dark, always strict', async () => {
  const { mermaid, configs } = stubMermaid()
  let dark = false
  const engine = await themedMermaid(
    async () => mermaid,
    () => dark,
    () => 'Test Sans',
    async () => undefined,
  )()
  if (!('parse' in engine)) throw new Error('expected a mermaid engine')
  await engine.render('a', 'graph LR; A-->B')
  dark = true
  await engine.render('b', 'graph LR; A-->B')
  expect(configs.map(config => [config['theme'], config['securityLevel']])).toEqual([
    ['neutral', 'strict'],
    ['dark', 'strict'],
  ])
})

it('ignores the theme the library would write, and initializes again only when light and dark change', async () => {
  const { mermaid, configs } = stubMermaid()
  const engine = await themedMermaid(
    async () => mermaid,
    () => false,
    () => 'Test Sans',
    async () => undefined,
  )()
  if (!('parse' in engine)) throw new Error('expected a mermaid engine')
  engine.initialize({ theme: 'base', securityLevel: 'loose' })
  await engine.parse('graph LR; A-->B')
  await engine.render('a', 'graph LR; A-->B')
  expect(configs).toEqual([diagramConfig(false, 'Test Sans')])
  expect(engine.mermaidAPI?.getSiteConfig?.()).toMatchObject({
    theme: 'neutral',
    securityLevel: 'strict',
  })
})

it('loads the engine once for every diagram', async () => {
  let loads = 0
  const { mermaid } = stubMermaid()
  const load = themedMermaid(
    async () => {
      loads += 1
      return mermaid
    },
    () => false,
    () => 'Test Sans',
    async () => undefined,
  )
  expect(await load()).toBe(await load())
  expect(loads).toBe(1)
})

it('measures labels in the resolved interface face, never in an unresolved variable', async () => {
  const { mermaid, configs } = stubMermaid()
  const engine = await themedMermaid(
    async () => mermaid,
    () => false,
    () => '"Omne Sans", sans-serif',
    async () => undefined,
  )()
  if (!('parse' in engine)) throw new Error('expected a mermaid engine')
  await engine.render('a', 'graph LR; A-->B')
  expect(configs[0]).toMatchObject({
    fontFamily: '"Omne Sans", sans-serif',
    themeVariables: { fontFamily: '"Omne Sans", sans-serif' },
  })
})
