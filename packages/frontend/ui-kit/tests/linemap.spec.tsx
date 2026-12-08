// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'

import { layoutLines, type LineLink, type LineRegion } from '../src/linemap/layout.ts'
import {
  LineMap,
  type LineFaces,
  type LineLinkFace,
  type LineState,
  type LineStopFace,
} from '../src/linemap/line-map.tsx'
import { railOf, ROW, runTrack } from '../src/linemap/track.ts'

afterEach(cleanup)

const stop = (id: string, body: LineRegion | null = null) => ({ id, body })
const way = (from: string, to: string, back = false): LineLink => ({ from, to, back })

const BODY: LineRegion = {
  start: 'kind',
  stops: [stop('kind'), stop('fix')],
  links: [way('kind', 'fix')],
}
const REGION: LineRegion = {
  start: 'take',
  stops: [stop('take'), stop('model'), stop('each', BODY), stop('finish')],
  links: [
    way('take', 'model'),
    way('model', 'each'),
    way('model', 'finish'),
    way('each', 'finish'),
    way('finish', 'take', true),
    way('model', 'model', true),
  ],
}

const QUIET: LineStopFace = {
  title: '',
  icon: 'process',
  hint: null,
  aside: null,
  ends: [],
  state: 'ahead',
  tail: null,
}
const UNWALKED: LineLinkFace = { walked: false, beads: [], hint: null }

function faces(
  stops: Readonly<Record<string, Partial<LineStopFace>>> = {},
  links: Readonly<Record<string, Partial<LineLinkFace>>> = {},
): LineFaces {
  return {
    stop: path => ({ ...QUIET, title: path.at(-1)!, ...stops[path.join('/')] }),
    link: (path, { from, to, back }) => ({
      ...UNWALKED,
      ...links[[...path, `${from}${back ? '~' : '>'}${to}`].join('/')],
    }),
  }
}

function drawn(
  given: LineFaces = faces(),
  selected: readonly string[] | null = null,
  onSelect: (path: readonly string[]) => void = () => undefined,
) {
  return render(
    <LineMap
      label="这一轮的环"
      region={REGION}
      faces={given}
      selected={selected}
      onSelect={onSelect}
    />,
  )
}

const rows = (): HTMLElement[] => screen.getAllByRole('option')
const row = (title: string): HTMLElement =>
  screen.getByRole('option', { name: new RegExp(`^${title}`) })
const lines = (host: HTMLElement, name: string): Element[] => [
  ...host.querySelectorAll(`[data-line="${name}"]`),
]

it('draws one row a stop, a body under its stop, in the order of the layout', () => {
  drawn()
  expect(screen.getByRole('listbox', { name: '这一轮的环' })).toBeTruthy()
  expect(
    rows().map(found => found.querySelector('.omne-linemap-words > span')?.textContent),
  ).toEqual(['take', 'model', 'each', 'kind', 'fix', 'finish'])
  expect(screen.getByRole('group', { name: 'each' }).contains(row('kind'))).toBe(true)
})

it.each<readonly [LineState, boolean]>([
  ['ahead', false],
  ['walked', false],
  ['doing', true],
  ['waiting', false],
  ['stopped', false],
])(
  'writes the state %s on its row; only the row being done carries the activity mark',
  (state, marked) => {
    drawn(faces({ model: { state } }))
    expect(row('model').dataset['state']).toBe(state)
    expect(row('model').querySelector('[data-loading-indicator]') !== null).toBe(marked)
    expect(row('take').dataset['state']).toBe('ahead')
  },
)

it.each<readonly [LineState, boolean]>([
  ['ahead', false],
  ['walked', false],
  ['doing', true],
  ['waiting', true],
  ['stopped', false],
])(
  'sweeps one stroke under a row in state %s only while it is where things stand',
  (state, swept) => {
    drawn(faces({ model: { state } }))
    expect(row('model').querySelector('.omne-linemap-wash') !== null).toBe(swept)
  },
)

it('marks the chosen row and nothing else, and says which row a click chose', () => {
  const chosen = vi.fn()
  drawn(faces({ 'each/kind': { state: 'doing' } }), ['each', 'kind'], chosen)
  expect(rows().filter(found => found.getAttribute('aria-selected') === 'true')).toEqual([
    row('kind'),
  ])
  expect(row('kind').dataset['selected']).toBe('true')
  expect(row('kind').dataset['state']).toBe('doing')
  expect(row('take').dataset['selected']).toBe('false')
  fireEvent.click(row('fix'))
  fireEvent.click(row('model'))
  expect(chosen.mock.calls).toEqual([[['each', 'fix']], [['model']]])
})

it('keeps one tab stop, the chosen row or else the first, and walks the rows with the arrow keys', () => {
  const { rerender } = drawn()
  expect(rows().map(found => found.tabIndex)).toEqual([0, -1, -1, -1, -1, -1])
  rerender(
    <LineMap
      label="这一轮的环"
      region={REGION}
      faces={faces()}
      selected={['each']}
      onSelect={() => undefined}
    />,
  )
  expect(rows().map(found => found.tabIndex)).toEqual([-1, -1, 0, -1, -1, -1])
  row('take').focus()
  fireEvent.keyDown(row('take'), { key: 'ArrowDown' })
  expect(document.activeElement).toBe(row('model'))
  row('each').focus()
  fireEvent.keyDown(row('each'), { key: 'ArrowDown' })
  expect(document.activeElement).toBe(row('kind'))
  fireEvent.keyDown(row('kind'), { key: 'ArrowUp' })
  fireEvent.keyDown(row('each'), { key: 'ArrowUp' })
  expect(document.activeElement).toBe(row('model'))
  fireEvent.keyDown(row('model'), { key: 'End' })
  expect(document.activeElement).toBe(row('finish'))
  fireEvent.keyDown(row('finish'), { key: 'ArrowDown' })
  expect(document.activeElement).toBe(row('finish'))
  fireEvent.keyDown(row('finish'), { key: 'Home' })
  expect(document.activeElement).toBe(row('take'))
  fireEvent.keyDown(row('take'), { key: 'ArrowUp' })
  expect(document.activeElement).toBe(row('take'))
  row('model').focus()
  expect(fireEvent.keyDown(screen.getByRole('listbox'), { key: 'ArrowDown' })).toBe(true)
  expect(fireEvent.keyDown(row('model'), { key: 'a' })).toBe(true)
  expect(document.activeElement).toBe(row('model'))
  expect(fireEvent.keyDown(row('model'), { key: 'ArrowDown' })).toBe(false)
  expect(document.activeElement).toBe(row('each'))
})

it('lays the region out again when it is given another one, and carries the class of its caller', () => {
  const { rerender } = drawn()
  const other: LineRegion = { start: 'only', stops: [stop('only')], links: [] }
  rerender(
    <LineMap
      label="另一张"
      className="mine"
      region={other}
      faces={faces()}
      selected={null}
      onSelect={() => undefined}
    />,
  )
  expect(rows().map(found => found.textContent)).toEqual(['only'])
  expect(screen.getByRole('listbox', { name: '另一张' }).className.split(' ')).toEqual([
    'omne-linemap',
    'mine',
  ])
})

it('writes the word on a side way, the ends after the name and what the caller put at the tail', () => {
  drawn(
    faces({
      model: {
        aside: '装不下时',
        hint: '模型调用',
        tail: <span>第 3 圈</span>,
        ends: [
          {
            key: 'fail',
            label: '失败',
            tone: 'failed',
            walked: true,
            count: 2,
            hint: '没有可用回复',
          },
          { key: 'return', label: '交回', tone: 'plain', walked: false, count: null, hint: null },
        ],
      },
    }),
  )
  const model = row('model')
  expect(model.title).toBe('模型调用')
  expect(model.querySelector('.omne-linemap-aside')?.textContent).toBe('装不下时')
  expect(model.querySelector('.omne-linemap-ends')?.textContent).toBe('→ 失败 2、交回')
  const [failed, returned] = [...model.querySelectorAll<HTMLElement>('[data-end]')]
  expect([failed!.dataset['tone'], failed!.dataset['walked'], failed!.title]).toEqual([
    'failed',
    'true',
    '没有可用回复',
  ])
  expect([returned!.dataset['tone'], returned!.dataset['walked']]).toEqual(['plain', 'false'])
  expect(model.querySelector('.omne-linemap-tail')?.textContent).toBe('第 3 圈')
  expect(model.querySelector('[data-loading-indicator]')).toBeNull()
  expect(
    row('take').querySelector('.omne-linemap-tail, .omne-linemap-ends, .omne-linemap-aside'),
  ).toBeNull()
  expect(row('take').title).toBe('')
})

it('draws the glyph the caller named, and the glyph for the unknown when the set has no such name', () => {
  drawn(faces({ model: { icon: 'done' }, take: { icon: 'no-such-glyph' } }))
  expect(row('model').querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('done')
  expect(row('take').querySelector('[data-icon]')?.getAttribute('data-icon')).toBe('unknown')
})

it('draws each line once and says on it whether it was walked', () => {
  const { container } = drawn(
    faces(
      {},
      {
        'take>model': { walked: true },
        'finish~take': { walked: true },
        'each/kind>fix': { walked: true },
      },
    ),
  )
  const names = [...container.querySelectorAll('[data-line]')].map(line =>
    line.getAttribute('data-line'),
  )
  expect(names.slice().sort()).toEqual(
    [
      'take>model',
      'model>each',
      'model>finish',
      'each>finish',
      'finish~take',
      'model~model',
      'kind>fix',
    ].sort(),
  )
  const walked = (name: string): string | null =>
    lines(container, name)[0]!.getAttribute('data-walked')
  expect(
    ['take>model', 'model>each', 'finish~take', 'model~model', 'kind>fix'].map(walked),
  ).toEqual(['true', 'false', 'true', 'false', 'true'])
  const back = (to: string): string | null | undefined =>
    container.querySelector(`[data-return="${to}"]`)?.getAttribute('data-walked')
  expect([back('take'), back('model')]).toEqual(['true', 'false'])
  const heads = (to: string): number =>
    container.querySelectorAll(`[data-return="${to}"] .omne-linemap-head`).length
  expect([heads('take'), heads('model')]).toEqual([2, 2])
  expect(container.querySelectorAll('[data-return="take"] > .omne-linemap-trunk')).toHaveLength(1)
  expect(container.querySelectorAll('[data-return="model"] > .omne-linemap-trunk')).toHaveLength(0)
  expect(container.querySelectorAll('.omne-linemap-bracket')).toHaveLength(1)
  expect(container.querySelector('.omne-linemap-body .omne-linemap-bracket')).not.toBeNull()
})

it('shows the dark ink of a line only through its own brush: every line has a mask of its own, wider than the line', () => {
  const { container } = drawn()
  const all = [...container.querySelectorAll('[data-line]')]
  const ids = all.map(line => line.querySelector('mask')!.id)
  expect(new Set(ids).size).toBe(7)
  expect(ids.every(id => id.length > 0)).toBe(true)
  expect(all.map(line => line.querySelector('.omne-linemap-wet')!.getAttribute('mask'))).toEqual(
    ids.map(id => `url(#${id})`),
  )
  expect(
    all.map(line =>
      Number(line.querySelector('.omne-linemap-brush')!.getAttribute('stroke-width')),
    ),
  ).toEqual(all.map(() => 2.26))
})

it('calls a return lane walked as soon as one stop has walked back by it', () => {
  const twice: LineRegion = {
    start: 'a',
    stops: [stop('a'), stop('b'), stop('c')],
    links: [way('a', 'b'), way('b', 'c'), way('b', 'a', true), way('c', 'a', true)],
  }
  const walked = (given: LineFaces): string | null | undefined =>
    render(
      <LineMap
        label="回路"
        region={twice}
        faces={given}
        selected={null}
        onSelect={() => undefined}
      />,
    )
      .container.querySelector('[data-return="a"]')
      ?.getAttribute('data-walked')
  expect(walked(faces({}, { 'c~a': { walked: true } }))).toBe('true')
  cleanup()
  expect(walked(faces())).toBe('false')
})

it('sets an activity mark by a bead being done on a way back too, on a branch and on a turn', () => {
  const doing = { beads: [{ key: 'p', hint: 'p', state: 'doing' as const }] }
  const { container } = drawn(faces({}, { 'finish~take': doing, 'model~model': doing }))
  expect(container.querySelectorAll('.omne-linemap-mark [data-loading-indicator]')).toHaveLength(2)
})

it('says what a line is in its hover when the caller has words for it', () => {
  const { container } = drawn(faces({}, { 'model>finish': { hint: '没有要做的动作时' } }))
  expect(lines(container, 'model>finish')[0]!.querySelector(':scope > title')?.textContent).toBe(
    '没有要做的动作时',
  )
  expect(lines(container, 'take>model')[0]!.querySelector('title')).toBeNull()
})

it('sets a bead on its line with its name in the hover, and an activity mark by the bead being done', () => {
  const { container } = drawn(
    faces(
      {},
      {
        'model>finish': {
          beads: [
            { key: 'before', hint: '环的点：收尾之前', state: 'doing' },
            { key: 'after', hint: '环的点：收尾之后', state: 'ahead' },
          ],
        },
      },
    ),
  )
  const beads = [...lines(container, 'model>finish')[0]!.querySelectorAll('[data-bead]')]
  expect(
    beads.map(bead => [bead.getAttribute('data-bead'), bead.getAttribute('data-state')]),
  ).toEqual([
    ['before', 'doing'],
    ['after', 'ahead'],
  ])
  expect(beads.map(bead => bead.querySelector('title')?.textContent)).toEqual([
    '环的点：收尾之前',
    '环的点：收尾之后',
  ])
  expect(container.querySelectorAll('.omne-linemap-mark [data-loading-indicator]')).toHaveLength(1)
  expect(lines(container, 'take>model')[0]!.querySelector('[data-bead]')).toBeNull()
})

it('moves nothing when where things stand changes: seats and lines keep their place', () => {
  const placed = (host: HTMLElement): string[] => [
    ...[...host.querySelectorAll<HTMLElement>('.omne-linemap-seat, .omne-linemap-region')].map(
      found => found.getAttribute('style') ?? '',
    ),
    ...[...host.querySelectorAll('[data-line] path, [data-return] path')].map(
      path => path.getAttribute('d') ?? '',
    ),
    ...[...host.querySelectorAll('svg.omne-linemap-lines')].map(
      svg => svg.getAttribute('viewBox') ?? '',
    ),
  ]
  const still = placed(drawn().container)
  cleanup()
  const moving = placed(
    drawn(
      faces(
        {
          take: { state: 'walked' },
          model: { state: 'doing', tail: '12 秒' },
          'each/kind': { state: 'stopped' },
        },
        { 'take>model': { walked: true }, 'model~model': { walked: true } },
      ),
      ['model'],
    ).container,
  )
  expect(still.length).toBeGreaterThan(20)
  expect(moving).toEqual(still)
})

it('sizes the lines by the rows: the canvas is a row high for every slot, bodies included', () => {
  const { container } = drawn()
  const [outer, inner] = [...container.querySelectorAll('svg.omne-linemap-lines')]
  expect(outer!.getAttribute('viewBox')).toMatch(/^0 0 \d+(\.\d+)? 192$/)
  expect(inner!.getAttribute('viewBox')).toMatch(/^0 0 \d+(\.\d+)? 64$/)
  const region = container.querySelector<HTMLElement>('.omne-linemap-region')!
  expect(region.style.getPropertyValue('--omne-linemap-span')).toBe('6')
})

it('places a seat and the words by the rail of its region, in rows of the canvas', () => {
  const { container } = drawn(
    faces({}, { 'model>finish': { beads: [{ key: 'p', hint: 'p', state: 'doing' }] } }),
  )
  const layout = layoutLines(REGION)
  const rail = railOf(layout, false)
  const outer = container.querySelector<HTMLElement>('.omne-linemap-region')!
  expect(Number(outer.style.getPropertyValue('--omne-linemap-rail'))).toBe(rail.width / ROW)
  const seat = (title: string): number =>
    Number(
      row(title)
        .querySelector<HTMLElement>('.omne-linemap-seat')!
        .style.getPropertyValue('--omne-linemap-at'),
    )
  expect(seat('take')).toBe(rail.lane(0) / ROW)
  expect(seat('each')).toBe(rail.lane(layout.rows.find(found => found.id === 'each')!.lane) / ROW)
  const inner = railOf(layout.rows.find(found => found.id === 'each')!.body!, true)
  expect(seat('kind')).toBe(inner.lane(0) / ROW)
  const mark = container.querySelector<HTMLElement>('.omne-linemap-mark')!
  const [at] = runTrack(
    layout,
    rail,
    layout.runs.find(run => run.to === 'finish' && run.from === 'model')!,
  ).beads(1)
  expect(Number(mark.style.getPropertyValue('--omne-linemap-x'))).toBe(at![0] / ROW)
  expect(Number(mark.style.getPropertyValue('--omne-linemap-y'))).toBe(at![1] / ROW)
})

it('draws the lines for the eye only and in the ink of where they sit; a row is a plain button of the row family', () => {
  const { container } = drawn(faces({ model: { state: 'doing' } }))
  for (const svg of container.querySelectorAll('svg.omne-linemap-lines, svg.omne-linemap-wash')) {
    expect([
      svg.getAttribute('aria-hidden'),
      svg.getAttribute('fill'),
      svg.getAttribute('focusable'),
    ]).toEqual(['true', 'currentColor', 'false'])
  }
  expect(
    container.querySelector('svg.omne-linemap-wash')?.getAttribute('preserveAspectRatio'),
  ).toBe('none')
  expect(container.querySelector('svg.omne-linemap-wash')?.getAttribute('viewBox')).toBe(
    `0 0 320 ${ROW}`,
  )
  expect(rows().map(found => [found.getAttribute('type'), found.dataset['control']])).toEqual(
    rows().map(() => ['button', 'row']),
  )
  expect(row('model').querySelector('[data-loading-indicator]')?.getAttribute('data-size')).toBe(
    'sm',
  )
})

it('tells a stop in a body from a stop whose name runs the two names together', () => {
  const twin: LineRegion = {
    start: 'ab',
    stops: [stop('ab'), stop('a', { start: 'b', stops: [stop('b')], links: [] })],
    links: [way('ab', 'a')],
  }
  render(
    <LineMap
      label="两站"
      region={twin}
      faces={faces()}
      selected={['a', 'b']}
      onSelect={() => undefined}
    />,
  )
  expect(rows().map(found => found.getAttribute('aria-selected'))).toEqual([
    'false',
    'false',
    'true',
  ])
})
