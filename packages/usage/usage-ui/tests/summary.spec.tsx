// @vitest-environment happy-dom
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { usageProtocol } from '@omne-harness/usage-protocol'
import {
  createUsageUiModule,
  memoryLayoutStore,
  usageExampleModule,
  usagePresentation,
} from '../src/cordis.tsx'
import { stubDom, TENANT } from './fixtures/dom.ts'
import { fakeUsage, measures, result } from './fixtures/fake-usage.ts'
import { startShell } from './fixtures/reference-shell.tsx'

beforeAll(stubDom)
afterEach(cleanup)

const settle = () =>
  act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 20))
  })
const unknownSum = { known: '0', unknown: 2, provisional: 0 }

async function summaryOf(
  total: ReturnType<typeof measures>,
  groups: ReturnType<typeof result>['groups'] = [],
) {
  const { root, shell } = await startShell()
  shell.tenant = TENANT
  const answer = { ...result(['source']), total, groups }
  await serveProtocol(
    root,
    usageProtocol,
    fakeUsage(() => ({ outcome: 'succeeded', body: answer })).client,
  )
  const store = memoryLayoutStore({
    tenant: [{ widget: 'usage.summary', width: 3, presentation: null }],
  })
  await root.plugin(createUsageUiModule({ store }))
  render(<>{shell.items('pages')[0]?.render({ scope: TENANT })}</>)
  await settle()
  return [...document.querySelectorAll('.omne-stat')].map(stat => stat.textContent)
}

describe('the summary widget writes what is unknown as unknown, never as zero', () => {
  it('counts the model requests from the model group only, and the tokens in short form', async () => {
    const base = measures(1)
    const figures = await summaryOf(
      {
        ...base,
        tokens: { ...base.tokens, input: { known: '98000', unknown: 0, provisional: 0 } },
      },
      [
        { key: ['tool'], measures: { ...measures(1), calls: 4 } },
        { key: ['model'], measures: { ...measures(1), calls: 3 } },
      ],
    )
    expect(figures[1]).toBe('Token（输入与输出）9.8万')
    expect(figures[2]).toBe('模型请求3')
  })

  it('adds the known side when only one of input and output is known', async () => {
    const base = measures(1)
    expect((await summaryOf({ ...base, tokens: { ...base.tokens, input: unknownSum } }))[1]).toBe(
      'Token（输入与输出）200',
    )
  })

  it('reads the known figures', async () => {
    expect(await summaryOf(measures(1))).toEqual([
      '费用0.012 USD1 笔费用不知道',
      'Token（输入与输出）1,200',
      '模型请求0',
      '缓存命中率25%',
      '首字延迟（中位）0.3 秒',
    ])
  })

  it('writes the cache efficiency under the hit rate, and what was not read by cause when any was not', async () => {
    const base = measures(1)
    const lost = (declared: string, expired: string, upstream: string, unexplained: string) => ({
      declared,
      expired,
      upstream,
      unexplained,
    })
    const efficient = { ...base.rates, cacheEfficiency: { kind: 'known' as const, value: '1' } }
    expect(
      (await summaryOf({ ...base, rates: efficient, cacheLost: lost('0', '0', '0', '0') }))[3],
    ).toBe('缓存命中率25%命中效率 100%')
    cleanup()
    const partly = { ...base.rates, cacheEfficiency: { kind: 'known' as const, value: '0.8' } }
    expect(
      (await summaryOf({ ...base, rates: partly, cacheLost: lost('12000', '0', '300', '0') }))[3],
    ).toBe('缓存命中率25%命中效率 80%；没读到：内容换过 1.2万、供应商没认 300')
    cleanup()
    const unknown = { ...base.rates, cacheEfficiency: { kind: 'unknown' as const } }
    expect((await summaryOf({ ...base, rates: unknown }))[3]).toBe('缓存命中率25%')
  })

  it('writes the warmth Model paid for only where it ran, with what it read and what it cost', async () => {
    const base = measures(1)
    const none = await summaryOf({ ...base, keepAlive: { units: 0, read: '0', cost: [] } })
    cleanup()
    expect(none).toEqual(await summaryOf(base))
    cleanup()
    const kept = {
      units: 3,
      read: '21000',
      cost: [{ unit: 'USD', known: '0.0015' }],
    }
    expect((await summaryOf({ ...base, keepAlive: kept }))[4]).toBe(
      '缓存保温3读回 2.1万 token，0.0015 USD',
    )
  })

  it('counts an estimate into the cost and says how much of it is estimated, apart from what is not known', async () => {
    const base = measures(1)
    const figures = await summaryOf({
      ...base,
      cost: {
        sums: [
          { unit: 'USD', known: '0.0123', estimated: '0.0746' },
          { unit: 'usd', known: '0', estimated: '0.5' },
        ],
        unknown: 3,
        estimated: 2,
      },
    })
    expect(figures[0]).toBe(
      '费用0.087 USD + 0.50 usd其中估算 0.075 USD + 0.50 usd（2 笔，按公布单价）；1 笔费用不知道',
    )
    cleanup()
    const all = await summaryOf({
      ...base,
      cost: { sums: [{ unit: 'USD', known: '0', estimated: '0.25' }], unknown: 1, estimated: 1 },
    })
    expect(all[0]).toBe('费用0.25 USD其中估算 0.25 USD（1 笔，按公布单价）')
  })

  it('writes unknown for a cost with no known sum, tokens all unknown, an unknown ratio and no latency', async () => {
    const base = measures(1)
    const figures = await summaryOf({
      ...base,
      tokens: { ...base.tokens, input: unknownSum, output: unknownSum },
      cost: { sums: [], unknown: 2 },
      rates: { ...base.rates, cacheHit: { kind: 'unknown' } },
      duration: { ...base.duration, toFirstContent: { count: 0, p50: null, p90: null } },
    })
    expect(figures).toEqual([
      '费用—2 笔费用不知道',
      'Token（输入与输出）—',
      '模型请求0',
      '缓存命中率—',
      '首字延迟（中位）—',
    ])
  })

  it('writes the cost unknown with the tokens it is reckoned on: no zero beside an unknown token count', async () => {
    const base = measures(1)
    const figures = await summaryOf({
      ...base,
      tokens: { ...base.tokens, input: unknownSum, output: unknownSum },
      cost: { sums: [], unknown: 0 },
    })
    expect(figures.slice(0, 2)).toEqual(['费用—', 'Token（输入与输出）—'])
  })

  it('writes a zero cost when nothing was payable and nothing is unknown, and joins two units', async () => {
    const base = measures(1)
    expect((await summaryOf({ ...base, cost: { sums: [], unknown: 0 } }))[0]).toBe('费用0 USD')
    cleanup()
    const two = {
      sums: [
        { unit: 'USD', known: '1.5' },
        { unit: 'CNY', known: '2' },
        { unit: 'EUR', known: '0' },
      ],
      unknown: 0,
    }
    expect((await summaryOf({ ...base, cost: two }))[0]).toBe('费用1.50 USD + 2.00 CNY')
  })
})

it('the example presentation draws a sparkline a series long, an unknown point left out of the line', async () => {
  const { root, shell } = await startShell()
  shell.tenant = TENANT
  usagePresentation.declare(shell)
  await root.plugin(usageExampleModule)
  const drawn = render(
    <>
      {usagePresentation.slot(
        shell,
        'series',
        {
          series: [{ key: 'a', label: 'A' }],
          rows: [
            { label: '1', values: { a: 2 } },
            { label: '2', values: { a: null } },
            { label: '3', values: {} },
          ],
        },
        entries => entries.find(entry => entry.id === 'example.sparklines')?.node,
      )}
    </>,
  )
  expect(drawn.container.querySelector('figcaption')?.textContent).toBe('（示例画法）')
  expect(drawn.container.querySelector('.omne-spark')?.getAttribute('aria-label')).toBe(
    'A：2、未知、未知',
  )
  expect(drawn.container.querySelector('li')?.textContent).toBe('A—')
})
