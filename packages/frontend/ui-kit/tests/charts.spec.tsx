// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  AreaChart,
  CHART_COPY,
  formatAmount,
  formatNumber,
  formatBytes,
  formatPercent,
  LineChart,
  ShareBar,
  ShareRing,
  Sparkline,
  StackedBarChart,
  StatBlock,
  UNKNOWN_TEXT,
} from '../src/index.ts'

// happy-dom lays nothing out; the responsive container needs a measured box to draw.
beforeAll(async () => {
  const box = { width: 480, height: 200, top: 0, left: 0, right: 480, bottom: 200, x: 0, y: 0 }
  HTMLElement.prototype.getBoundingClientRect = () => ({ ...box, toJSON: () => box }) as DOMRect
  for (const [name, value] of [
    ['clientWidth', 480],
    ['clientHeight', 200],
    ['offsetWidth', 480],
    ['offsetHeight', 200],
  ] as const)
    Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get: () => value })
  render(<LineChart label="先取来画图的那一份" series={series} rows={rows} />)
  await waitFor(() => expect(document.querySelector('.recharts-surface')).not.toBeNull(), {
    timeout: 50_000,
  })
  cleanup()
}, 60_000)
afterEach(cleanup)

const settle = () => new Promise(resolve => setTimeout(resolve, 30))
const series = [
  { key: 'input', label: '输入' },
  { key: 'output', label: '输出' },
]
const rows = [
  { label: '11-18', values: { input: 1200, output: 30 } },
  { label: '11-19', values: { input: null, output: 45 } },
]
const COLOR_ATTRIBUTES = ['fill', 'stroke', 'stop-color', 'color', 'style']

function colorsOf(root: Element): string[] {
  return [...root.querySelectorAll('svg, svg *')].flatMap(element =>
    COLOR_ATTRIBUTES.map(name => element.getAttribute(name)).filter(
      (value): value is string => value !== null,
    ),
  )
}

describe('the number formats', () => {
  it('groups, abbreviates, writes percents and amounts, and writes unknown as a dash, never as zero', () => {
    expect(formatNumber(1234567)).toBe('1,234,567')
    expect(formatNumber(1234567, { compact: true })).toBe('123.5万')
    expect(formatNumber(9999, { compact: true })).toBe('9,999')
    expect(formatNumber(10_000, { compact: true })).toBe('1万')
    expect(formatNumber(1.23456)).toBe('1.23')
    expect(UNKNOWN_TEXT).toBe('—')
    expect(formatNumber(0)).toBe('0')
    expect(formatPercent(0.4567)).toBe('45.7%')
    expect(formatAmount('12345.0163', 'USD')).toBe('12,345.02 USD')
    expect(formatAmount('90071992547409931234.565', 'USD')).toBe(
      '90,071,992,547,409,931,234.57 USD',
    )
    expect(formatAmount('-0.5', 'USD')).toBe('-0.50 USD')
    expect(formatAmount('7', 'CNY')).toBe('7.00 CNY')
    expect(formatAmount('0.0123', 'USD')).toBe('0.012 USD')
    expect(formatAmount('0.0000049', 'USD')).toBe('0.0000049 USD')
    expect(formatAmount('0', 'USD')).toBe('0 USD')
    expect(formatAmount('1.5')).toBe('1.50')
    expect(formatBytes(14)).toBe('14 字节')
    expect(formatBytes(2048)).toBe('2 KB')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(5 * 1024 * 1024)).toBe('5 MB')
    expect(formatBytes(3 * 1024 ** 3)).toBe('3 GB')
    for (const unknown of [
      formatNumber(null),
      formatNumber(Number.NaN),
      formatPercent(null),
      formatAmount(null, 'USD'),
      formatBytes(null),
      formatAmount('1e3', 'USD'),
      formatAmount('01', 'USD'),
    ])
      expect(unknown).toBe(UNKNOWN_TEXT)
  })
})

describe.each([
  ['stacked bars', StackedBarChart, 'recharts-bar'],
  ['a line', LineChart, 'recharts-line'],
  ['an area', AreaChart, 'recharts-area'],
] as const)('a series chart drawn as %s', (_name, Chart, mark) => {
  it('draws SVG whose colors come only from the style variables, inserts no stylesheet, and is reachable by keyboard', async () => {
    const before = document.querySelectorAll('style, link[rel="stylesheet"]').length
    const { container } = render(<Chart label="按天的 token" series={series} rows={rows} />)
    await settle()
    const figure = container.querySelector('figure')
    expect(figure?.getAttribute('aria-label')).toBe('按天的 token')
    expect(figure?.dataset['state']).toBe('drawn')
    const svg = container.querySelector('svg.recharts-surface')
    expect(svg).not.toBeNull()
    expect(svg?.getAttribute('tabindex')).toBe('0')
    expect(container.querySelector('figure.omne-chart')).toBe(figure)
    expect(container.querySelectorAll(`.${mark}`).length).toBe(2)
    const others = ['recharts-bar', 'recharts-line', 'recharts-area'].filter(
      other => other !== mark,
    )
    expect(others.filter(other => container.querySelector(`.${other}`) !== null)).toEqual([])
    const painted = container.querySelectorAll(
      `.${mark} *, .recharts-cartesian-axis *, .recharts-cartesian-grid *`,
    )
    const paint = [...painted]
      .flatMap(node => ['fill', 'stroke'].map(name => node.getAttribute(name)))
      .filter((value): value is string => value !== null)
    expect(new Set(paint)).toEqual(new Set(['currentColor', 'none']))
    expect(container.querySelector('.recharts-cartesian-grid-vertical')).toBeNull()
    expect(container.querySelector('.recharts-cartesian-axis-tick-line')).toBeNull()
    if (mark === 'recharts-bar') {
      const widths = [...container.querySelectorAll('.recharts-rectangle')].map(bar =>
        Number(bar.getAttribute('width')),
      )
      expect(widths.length).toBeGreaterThan(0)
      expect(new Set(widths)).toEqual(new Set([32]))
      const lefts = [...container.querySelectorAll('.recharts-rectangle')].map(bar =>
        Number(bar.getAttribute('x')),
      )
      expect(lefts.every(left => left >= 56)).toBe(true)
    }
    expect(container.querySelectorAll('.omne-chart-color-1').length).toBeGreaterThan(0)
    expect(container.querySelectorAll('.omne-chart-color-2').length).toBeGreaterThan(0)
    expect(
      colorsOf(container).filter(value => /#[0-9a-f]{3,8}\b|rgb\(|hsl\(/i.test(value)),
    ).toEqual([])
    expect(document.querySelectorAll('style, link[rel="stylesheet"]').length).toBe(before)
  })

  it('walks the data points by keyboard, each shown with its series and formatted values', async () => {
    const { container } = render(<Chart label="按天的 token" series={series} rows={rows} />)
    await settle()
    const svg = container.querySelector('svg.recharts-surface') as SVGElement
    expect(container.querySelector('.omne-chart-tooltip')).toBeNull()
    await act(async () => {
      fireEvent.focus(svg)
      fireEvent.keyDown(svg, { key: 'ArrowRight' })
      await settle()
    })
    const tip = () => container.querySelector('.omne-chart-tooltip')
    expect(tip()?.textContent).toMatch(/^11-1[89]/)
    for (let step = 0; step < 2 && !tip()?.textContent?.startsWith('11-19'); step += 1)
      await act(async () => {
        fireEvent.keyDown(svg, { key: 'ArrowRight' })
        await settle()
      })
    expect(tip()?.textContent).toContain('11-19')
    expect(tip()?.textContent).toContain('输出：45')
    expect(tip()?.textContent).toContain(`输入：${UNKNOWN_TEXT}`)
    expect(tip()?.querySelector('[aria-label="未知"]')).not.toBeNull()
    expect(tip()?.querySelector('.omne-chart-swatch.omne-chart-color-2')).not.toBeNull()
    expect(container.querySelector('.omne-chart-cursor')).not.toBeNull()
    expect(colorsOf(container).filter(value => /#[0-9a-f]{3,8}\b|rgb\(/i.test(value))).toEqual([])
    await act(async () => {
      fireEvent.blur(svg)
      await settle()
    })
    expect(tip()).toBeNull()
  })

  it('gives the same data as a table, with an unknown cell written as unknown', async () => {
    const { container } = render(<Chart label="按天的 token" series={series} rows={rows} />)
    await settle()
    const cells = [...container.querySelectorAll('.omne-chart-table tbody tr')].map(row =>
      [...row.children].map(cell => cell.textContent),
    )
    expect(cells).toEqual([
      ['11-18', '1,200', '30'],
      ['11-19', UNKNOWN_TEXT, '45'],
    ])
    const heads = container.querySelectorAll('.omne-chart-table thead th')
    expect([...heads].map(cell => cell.textContent)).toEqual(['输入', '输出'])
    expect(container.querySelector('.omne-chart-table [aria-label="未知"]')).not.toBeNull()
  })

  it('names each series in a legend in its color when there is more than one, and draws none for one', async () => {
    const { container } = render(<Chart label="按天的 token" series={series} rows={rows} />)
    await settle()
    const legend = [...container.querySelectorAll('.omne-chart-legend li')].map(item => [
      item.textContent,
      item.querySelector('.omne-chart-swatch')?.className.match(/omne-chart-color-\d/u)?.[0],
    ])
    expect(legend).toEqual([
      ['输入', 'omne-chart-color-1'],
      ['输出', 'omne-chart-color-2'],
    ])
    cleanup()
    const one = render(<Chart label="输入" series={series.slice(0, 1)} rows={rows} />).container
    await settle()
    expect(one.querySelector('.omne-chart-legend')).toBeNull()
  })

  it('marks an x with an unknown value on the plot, and names a run of the same unknown once: 未知 when all are unknown there, how many when some are', async () => {
    const week = [
      { label: '11-17', values: { input: 0, output: 0 } },
      { label: '11-18', values: { input: null, output: null } },
      { label: '11-19', values: { input: null, output: null } },
      { label: '11-20', values: { input: null, output: 4 } },
    ]
    const { container } = render(<Chart label="按天的 token" series={series} rows={week} />)
    await settle()
    expect(container.querySelector('figure')?.dataset['state']).toBe('drawn')
    const marks = [...container.querySelectorAll('.omne-chart-unknown line')].map(line =>
      line.getAttribute('x'),
    )
    expect(marks).toEqual(['11-18', '11-19', '11-20'])
    const words = [...container.querySelectorAll('.omne-chart-plot text')].map(
      text => text.textContent,
    )
    expect(words.filter(word => word?.startsWith('未知'))).toEqual(['未知', '未知 1 项'])
    expect(
      container.querySelector('.omne-chart-unknown line')?.getAttribute('stroke-dasharray'),
    ).toBe('3 3')
  })

  it('names an unknown on the first x from its line rightward, clear of the numbers on the y axis', async () => {
    const week = [
      { label: '11-17', values: { input: null, output: null } },
      { label: '11-18', values: { input: 3, output: 4 } },
    ]
    const { container } = render(<Chart label="按天的 token" series={series} rows={week} />)
    await settle()
    const named = [...container.querySelectorAll('.omne-chart-plot text')].find(
      text => text.textContent === '未知',
    )
    expect(named?.getAttribute('text-anchor')).toBe('start')
  })

  it('folds the table behind the kit disclosure, never a native one', async () => {
    const { container, getByRole } = render(
      <Chart label="按天的 token" series={series} rows={rows} />,
    )
    await settle()
    expect(container.querySelector('details, summary')).toBeNull()
    const trigger = getByRole('button', { name: '表格' })
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
    await act(async () => {
      fireEvent.click(trigger)
      await settle()
    })
    expect(trigger.getAttribute('aria-expanded')).toBe('true')
  })

  it('says there is no data for no rows, says nothing is usable when all are unknown, and draws one row', async () => {
    const none = render(<Chart label="空" series={series} rows={[]} />)
    expect(none.container.querySelector('figure')?.dataset['state']).toBe('empty')
    expect(none.container.querySelector('svg')).toBeNull()
    expect(none.container.textContent).toContain('这段时间没有数据')
    expect(none.container.querySelector('.omne-chart-table')).toBeNull()
    const noSeries = render(<Chart label="空" series={[]} rows={rows} />)
    expect(noSeries.container.querySelector('figure')?.dataset['state']).toBe('empty')
    noSeries.unmount()
    const sparseRows = [
      { label: '11-17', values: { input: null, output: null } },
      { label: '11-18', values: { input: 5, output: null } },
      { label: '11-19', values: { input: null, output: 7 } },
    ]
    const sparse = render(<Chart label="稀疏" series={series} rows={sparseRows} />)
    expect(sparse.container.querySelector('figure')?.dataset['state']).toBe('drawn')
    sparse.unmount()
    none.unmount()
    const unknown = render(
      <Chart
        label="未知"
        series={series}
        rows={[{ label: '11-19', values: { input: null, output: null } }]}
      />,
    )
    expect(unknown.container.querySelector('figure')?.dataset['state']).toBe('unknown')
    expect(unknown.container.querySelector('svg.recharts-surface')).toBeNull()
    expect(unknown.container.textContent).toContain('没有可用的数')
    expect(unknown.container.querySelector('.omne-chart-table')).not.toBeNull()
    unknown.unmount()
    const one = render(<Chart label="一个" series={series} rows={[rows[0]!]} />)
    await settle()
    expect(one.container.querySelector('figure')?.dataset['state']).toBe('drawn')
    expect(one.container.querySelector('svg.recharts-surface')).not.toBeNull()
  })
})

describe.each([
  ['a line', LineChart],
  ['an area', AreaChart],
] as const)('%s with a point that has no known neighbour', (_name, Chart) => {
  const one = [{ key: 'p50', label: '中位' }]
  const week = ['11-14', '11-15', '11-16', '11-17', '11-18', '11-19', '11-20']

  it('marks that point with a dot in the series color, since a line through one point draws nothing', async () => {
    const lone = week.map((label, at) => ({ label, values: { p50: at === 6 ? 1302 : null } }))
    const { container } = render(<Chart label="延迟" series={one} rows={lone} />)
    await settle()
    const dots = [...container.querySelectorAll('circle.omne-chart-point')]
    expect(dots).toHaveLength(1)
    expect(dots[0]?.getAttribute('fill')).toBe('currentColor')
    expect(dots[0]?.getAttribute('stroke')).toBe('none')
    expect(dots[0]?.closest('[class*="omne-chart-color-1"]')).not.toBeNull()
  })

  it('draws no dot where the line reaches the point from a known neighbour', async () => {
    const pair = week.map((label, at) => ({ label, values: { p50: at >= 5 ? 1000 + at : null } }))
    const { container } = render(<Chart label="延迟" series={one} rows={pair} />)
    await settle()
    expect(container.querySelectorAll('circle.omne-chart-point')).toHaveLength(0)
  })
})

describe('the share bar', () => {
  const parts = [
    { key: 'a', label: '模型 A', value: 3 },
    { key: 'z', label: '模型 Z', value: 0 },
    { key: 'b', label: '模型 B', value: 1 },
    { key: 'c', label: '模型 C', value: null },
  ]

  it('splits the known parts in proportion, each a focusable segment, and counts the unknown apart', () => {
    const { container } = render(<ShareBar label="按模型" parts={parts} />)
    const segments = [...container.querySelectorAll('rect')]
    expect(segments.map(rect => Number(rect.getAttribute('width')))).toEqual([75, 25])
    expect(segments.map(rect => Number(rect.getAttribute('x')))).toEqual([0, 75])
    expect(segments.map(rect => rect.getAttribute('class'))).toEqual([
      'omne-chart-mark omne-chart-color-1',
      'omne-chart-mark omne-chart-color-3',
    ])
    const table = [...container.querySelectorAll('.omne-chart-table tr')].map(row =>
      [...row.children].map(cell => cell.textContent),
    )
    expect(table).toEqual([
      ['模型 A', '3', '75%'],
      ['模型 Z', '0', '0%'],
      ['模型 B', '1', '25%'],
      ['模型 C', UNKNOWN_TEXT, UNKNOWN_TEXT],
    ])
    const swatch = '.omne-chart-legend .omne-chart-swatch.omne-chart-color-3'
    expect(container.querySelector(swatch)).not.toBeNull()
    expect(segments.map(rect => rect.getAttribute('tabindex'))).toEqual(['0', '0'])
    expect(segments[0]?.getAttribute('aria-label')).toBe('模型 A 3（75%）')
    expect(container.textContent).toContain('未知 1 项')
    cleanup()
    const known = render(<ShareBar label="按模型" parts={parts.slice(0, 3)} />).container
    expect(known.textContent).not.toContain('未知')
    expect(colorsOf(container).every(value => value === 'currentColor')).toBe(true)
  })

  it('is empty with no parts or only zeros, and unknown when every part is unknown', () => {
    for (const none of [[], [{ key: 'a', label: 'A', value: 0 }]])
      expect(
        render(<ShareBar label="空" parts={none} />).container.querySelector('figure')?.dataset[
          'state'
        ],
      ).toBe('empty')
    expect(
      render(
        <ShareBar label="未知" parts={[{ key: 'a', label: 'A', value: null }]} />,
      ).container.querySelector('figure')?.dataset['state'],
    ).toBe('unknown')
  })
})

describe('the sparkline and the stat block', () => {
  it('breaks the line at an unknown point instead of dropping to zero, and reads the values out', () => {
    const { container } = render(<Sparkline label="每小时" values={[1, 3, null, 2, 4]} />)
    const paths = [...container.querySelectorAll('path')].map(path => path.getAttribute('d'))
    expect(paths).toEqual(['M0.00,20.00L25.00,6.67', 'M75.00,13.33L100.00,0.00'])
    const spark = container.querySelector('svg')?.getAttribute('class')
    expect(spark).toBe('omne-spark omne-chart-mark omne-chart-color-1')
    expect(container.querySelector('svg')?.getAttribute('aria-label')).toBe(
      '每小时：1、3、未知、2、4',
    )
    cleanup()
    const dOf = (root: Element) =>
      [...root.querySelectorAll('path')].map(path => path.getAttribute('d'))
    expect(dOf(render(<Sparkline label="一个" values={[5]} />).container)).toEqual([
      'M0.00,20.00h0.01',
    ])
    cleanup()
    const flat = render(<Sparkline label="平" values={[3, 3]} />).container
    expect(dOf(flat)).toEqual(['M0.00,20.00L100.00,20.00'])
    cleanup()
    const edges = render(<Sparkline label="两头未知" values={[null, 1, 2, null]} />).container
    expect(dOf(edges)).toEqual(['M33.33,20.00L66.67,0.00'])
    cleanup()
    for (const [values, state] of [
      [[], 'empty'],
      [[null, null], 'unknown'],
    ] as const) {
      const none = render(<Sparkline label="空" values={values} />).container
      expect(none.querySelector('svg')).toBeNull()
      expect(none.querySelector('.omne-spark')?.getAttribute('data-state')).toBe(state)
      expect(none.querySelector('.omne-spark')?.getAttribute('aria-label')).toBe('空：没有可用的数')
      cleanup()
    }
  })

  it('shows a value or the unknown dash, with its label and detail', () => {
    const { container } = render(
      <StatBlock label="费用" value={formatAmount('0.0123', 'USD')} detail="2 笔未知" />,
    )
    expect(container.textContent).toBe('费用0.012 USD2 笔未知')
    cleanup()
    const bare = render(<StatBlock label="费用" value={null} />).container
    expect(bare.textContent).toBe(`费用${UNKNOWN_TEXT}`)
    expect(bare.querySelector('.omne-stat-detail')).toBeNull()
  })
})

describe('the chart words', () => {
  const copy = {
    empty: 'No data',
    unknown: 'Nothing usable',
    unknownValue: 'Unknown',
    unread: 'No plot',
    table: 'Table',
    unknownCount: (count: number) => `${count} unknown`,
  }

  it('are Chinese unless the caller gives its own', () => {
    expect(CHART_COPY.unknownValue).toBe('未知')
    const series = [{ key: 'a', label: 'A' }]
    const empty = render(<LineChart label="L" series={series} rows={[]} copy={copy} />).container
    expect(empty.textContent).toContain('No data')
    cleanup()
    const unknownRow = [{ label: 'd', values: { a: null } }]
    const unknown = render(
      <StackedBarChart label="B" series={series} rows={unknownRow} copy={copy} />,
    ).container
    expect(unknown.textContent).toContain('Nothing usable')
    expect(unknown.querySelector('.omne-chart-table button')?.textContent).toBe('Table')
    expect(unknown.querySelector('.omne-chart-table [aria-label="Unknown"]')).not.toBeNull()
    cleanup()
    const parts = [
      { key: 'a', label: 'A', value: 1 },
      { key: 'b', label: 'B', value: null },
    ]
    expect(
      render(<ShareBar label="S" parts={parts} copy={copy} />).container.textContent,
    ).toContain('1 unknown')
    cleanup()
    const spark = render(<Sparkline label="P" values={[1, null]} copy={copy} />).container
    expect(spark.querySelector('svg')?.getAttribute('aria-label')).toBe('P：1、Unknown')
    cleanup()
    const none = render(<Sparkline label="P" values={[]} copy={copy} />).container
    expect(none.querySelector('.omne-spark')?.getAttribute('aria-label')).toBe('P：Nothing usable')
    cleanup()
    const stat = render(<StatBlock label="T" value={null} copy={copy} />).container
    expect(stat.querySelector('[aria-label="Unknown"]')).not.toBeNull()
  })
})

describe('ShareRing', () => {
  const filled = (share: number) =>
    Number(
      render(<ShareRing share={share} />)
        .container.querySelector('.omne-share-ring-fill')
        ?.getAttribute('stroke-dasharray')
        ?.split(' ')[0],
    )
  it.each([
    [0, 0],
    [25, 0.25],
    [100, 1],
    [140, 1],
    [-5, 0],
  ])('a share of %s fills %s of the ring, never past full', (share, part) => {
    expect(filled(share)).toBeCloseTo(part * 2 * Math.PI * 5, 5)
  })
  it('carries no words and is hidden from the reader: the one using it names it', () => {
    const svg = render(<ShareRing share={40} />).container.querySelector('svg')
    expect(svg?.getAttribute('aria-hidden')).toBe('true')
    expect(svg?.textContent).toBe('')
  })
})
