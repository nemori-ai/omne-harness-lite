// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { definePoint } from '@omne-harness/shell-contract'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { usageProtocol } from '@omne-harness/usage-protocol'
import { encodeInstant, type Instant } from '@omne-harness/utc-instant'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createUsageUiModule } from '../src/cordis.tsx'
import { instant, stubCharts, TENANT } from './fixtures/dom.ts'
import { fakeUsage, measures, result, type Answer, type Call } from './fixtures/fake-usage.ts'
import { startShell } from './fixtures/reference-shell.tsx'

beforeAll(stubCharts, 60_000)
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

const session = {
  encode: (value: { session: string }) => value.session,
  decode: (text: string) => ({ session: text }),
}
const settle = () =>
  act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 20))
  })

async function mounted(answer?: (call: Call) => Answer | undefined, refreshMs?: number) {
  const { root, shell } = await startShell()
  shell.tenant = TENANT
  const side = definePoint({ title: 'test', name: 'session.side', subject: session })
  side.declare(shell)
  const fake = fakeUsage(answer)
  await serveProtocol(root, usageProtocol, fake.client)
  await root.plugin(
    createUsageUiModule({ sessionSide: side, ...(refreshMs === undefined ? {} : { refreshMs }) }),
  )
  const draw = async (where: 'page' | 'side', wrap = (node: React.ReactNode) => node) => {
    const node =
      where === 'page'
        ? shell.items('pages')[0]?.render({ scope: TENANT })
        : shell
            .items('attached')
            .find(item => item.anchor === 'session.side')
            ?.render({ scope: TENANT, subject: 'a'.repeat(64) })
    const view = render(<>{wrap(node)}</>)
    await settle()
    return view
  }
  const asked = () => fake.calls.map(call => (call.body['groupBy'] as string[] | undefined) ?? [])
  return { fake, draw, asked }
}
const card = (id: string) => document.querySelector<HTMLElement>(`[data-widget="${id}"]`)!

describe('账号页：用了多少，花在哪，有没有不对劲', () => {
  it('打开只问三次：这一段按模型，上一段，这一段按来源；换看哪个数不再问', async () => {
    const t = await mounted()
    await t.draw('page')
    expect(t.asked()).toEqual([['source', 'model'], ['source'], ['source']])
    fireEvent.click(screen.getByRole('radio', { name: /模型请求/u }))
    await settle()
    expect(card('usage.spent').textContent).toContain('模型请求的走势')
    expect(t.fake.calls).toHaveLength(3)
    fireEvent.click(within(card('usage.where')).getByRole('button', { name: '按用途' }))
    await settle()
    expect(t.asked().at(-1)).toEqual(['source', 'purpose'])
    expect(t.fake.calls).toHaveLength(4)
  })

  it('一句话说清用了多少、和上一段比、几笔不知道', async () => {
    const t = await mounted(call => {
      if (JSON.stringify(call.body['groupBy']) !== '["source"]') return undefined
      const body = result(['source'])
      const cost = { sums: [{ unit: 'USD', known: '0.0023' }], unknown: 0 }
      return { outcome: 'succeeded', body: { ...body, total: { ...body.total, cost } } }
    })
    await t.draw('page')
    const said = card('usage.spent').textContent ?? ''
    expect(said).toContain('近 7 天的费用0.012 USD')
    expect(said).toContain('比再往前 7 天多 0.01 USD。1 笔费用不知道。')
  })

  it('没有请求时只说一句，不画坐标，不排一串零', async () => {
    const t = await mounted(call => {
      const body = result(call.body['groupBy'] as string[])
      return {
        outcome: 'succeeded',
        body: { ...body, groups: [], total: { ...measures(0), units: 0 } },
      }
    })
    await t.draw('page')
    expect(card('usage.spent').textContent).toContain('这 7 天没有模型请求。')
    expect(document.querySelector('.recharts-surface, table')).toBeNull()
    expect(card('usage.where').childElementCount).toBe(0)
    expect(card('usage.signs').childElementCount).toBe(0)
  })

  it('快慢只算模型请求；没成的写原因，认不出的照原名写；没有依据的不写是谁叫停的', async () => {
    const requests = {
      ...measures(1),
      failed: [
        { cause: 'stream-lost', count: 2 },
        { cause: 'brand-new', count: 1 },
      ],
      interrupted: 4,
      duration: {
        ...measures(1).duration,
        whole: { count: 3, p50: 3900, p90: 11_200 },
      },
    }
    const t = await mounted(call =>
      JSON.stringify(call.body['groupBy']) === '["source"]'
        ? {
            outcome: 'succeeded',
            body: {
              ...result(['source']),
              groups: [
                { key: ['model'], measures: requests },
                { key: ['tool'], measures: { ...measures(1), duration: SLOW } },
              ],
            },
          }
        : undefined,
    )
    await t.draw('page')
    const signs = card('usage.signs').textContent ?? ''
    expect(signs).toContain('整次3.9 秒・11.2 秒')
    expect(signs).toContain('没成的3 笔')
    expect(signs).toContain('连接断开2 笔')
    expect(signs).toContain('brand-new1 笔')
    expect(signs).toContain('中途停下的4 笔')
  })
})
const SLOW = { ...measures(1).duration, whole: { count: 1, p50: 60_000, p90: 60_000 } }

describe('会话侧边：还能装多少，这个会话用了多少', () => {
  const lived = (call: Call): Answer | undefined => {
    if (call.operation !== 'query-usage') return undefined
    const body = result(call.body['groupBy'] as string[])
    return {
      outcome: 'succeeded',
      body: { ...body, coverage: { ...body.coverage, earliest: instant('2026-11-19T08:10:00Z') } },
    }
  }

  it('先说还能装多少，再说用了多少；整个会话算一回，没有时间段可选', async () => {
    const t = await mounted(lived)
    await t.draw('side')
    const cards = [...document.querySelectorAll<HTMLElement>('.usage-card')]
    expect(cards.map(item => item.dataset['widget'])).toEqual([
      'usage.room',
      'usage.session-spent',
      'usage.session-signs',
    ])
    expect(cards[0]!.textContent).toContain('已用 0.8%')
    expect(within(cards[0]!).getByRole('img').getAttribute('aria-label')).toContain('先压缩 80%')
    expect(cards[1]!.textContent).toContain('0.012 USD')
    expect(cards[2]!.textContent).toContain('没成的没有')
    expect(screen.queryByRole('group', { name: '时间段' })).toBeNull()
    expect(t.fake.calls.filter(call => call.operation === 'query-usage')).toHaveLength(2)
  })
})

it.each(['page', 'side'] as const)('%s 挂上了却没人看见时一次都不问，到点也不问', async where => {
  const t = await mounted(undefined, 40)
  await t.draw(where, node => <div hidden>{node}</div>)
  await act(() => new Promise(done => setTimeout(done, 120)))
  expect(t.fake.calls).toEqual([])
})

it('上一段没有记录：照直说，不画参照的横线；不到一百毫秒不说成零秒', async () => {
  const quick = { count: 3, p50: 12, p90: 40 }
  const t = await mounted(call => {
    const body = result(call.body['groupBy'] as string[])
    const alone = call.body['groupBy'] as string[]
    const until = encodeInstant((call.body['range'] as { to: Instant }).to)
    const past = alone.length === 1 && Date.parse(until) < Date.now() - 6 * 86_400_000
    const total = past ? { ...body.total, units: 0, calls: 0 } : body.total
    const groups = body.groups.map(group => ({
      ...group,
      measures: {
        ...group.measures,
        duration: { ...group.measures.duration, toFirstContent: quick },
      },
    }))
    return { outcome: 'succeeded', body: { ...body, total, groups } }
  })
  await t.draw('page')
  expect(card('usage.spent').textContent).toContain('再往前 7 天没有记录。')
  expect(card('usage.spent').textContent).not.toContain('横线')
  expect(card('usage.spent').querySelector('.omne-chart-marks')).toBeNull()
  expect(card('usage.signs').textContent).toContain('首字不到 0.1 秒・不到 0.1 秒')
})

it('估出来的钱算进费用，占比与走势也算上，写明其中多少是估的；完全不知道的另说', async () => {
  const cost = { sums: [{ unit: 'USD', known: '1', estimated: '0.5' }], unknown: 3, estimated: 2 }
  const t = await mounted(call => {
    const body = result(call.body['groupBy'] as string[])
    const groups = body.groups.map(group => ({ ...group, measures: { ...group.measures, cost } }))
    const [first] = body.buckets
    const buckets = first === undefined ? [] : [{ ...first, groups }]
    return {
      outcome: 'succeeded',
      body: { ...body, total: { ...body.total, cost }, groups, buckets },
    }
  })
  await t.draw('page')
  const said = card('usage.spent').textContent
  expect(said).toContain('1.50 USD')
  expect(said).toContain('其中估算 0.50 USD（2 笔，按公布单价）。1 笔费用不知道。')
  expect(card('usage.where').textContent).toContain('1.50100%')
})

it('到点重读只读还在走的，不重读已经过完的一段；人按刷新时都重读', async () => {
  const t = await mounted(undefined, 60)
  await t.draw('page')
  await act(() => new Promise(done => setTimeout(done, 100)))
  const windows = t.fake.calls.map(call =>
    encodeInstant((call.body['range'] as { from: Instant }).from),
  )
  const before = windows[1]
  expect(t.fake.calls.length).toBeGreaterThan(3)
  expect(windows.filter(range => range === before)).toHaveLength(1)
})
