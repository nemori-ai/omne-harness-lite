// @vitest-environment happy-dom
import { act, cleanup, render, screen } from '@testing-library/react'
import { definePoint, partsOn } from '@omne-harness/shell-contract'
import { serveProtocol } from '@omne-harness/shell-contract/testing'
import { usageProtocol } from '@omne-harness/usage-protocol'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import {
  createUsageUiModule,
  USAGE_IN_SESSION,
  USAGE_PAGE,
  USAGE_STATUS,
  usagePresentation,
  usageWidget,
} from '../src/cordis.tsx'
import type { Layouts } from '../src/index.ts'
import { SINGLE_CARDS, stubCharts, TENANT } from './fixtures/dom.ts'
import { fakeUsage, KNOWN_OCCUPANCY, type Answer, type Call } from './fixtures/fake-usage.ts'
import { startShell as startBare, type ReferenceShell } from './fixtures/reference-shell.tsx'

beforeAll(stubCharts, 60_000)
afterEach(cleanup)

const session = {
  encode: (value: { session: string }) => value.session,
  decode: (text: string) => ({ session: text }),
}
const sessionSide = definePoint({ title: 'test', name: 'session.side', subject: session })
const sessionStatus = definePoint({ title: 'test', name: 'session.status', subject: session })

/** The host of these points is not on this tree: the case stands in for it and declares them. */
async function startShell() {
  const started = await startBare()
  for (const point of [sessionSide, sessionStatus]) point.declare(started.shell)
  return started
}
const SESSION = 'a'.repeat(64)

const settle = () =>
  act(async () => {
    for (let round = 0; round < 5; round += 1) await Promise.resolve()
    await new Promise(resolve => setTimeout(resolve, 20))
  })

async function mounted(layouts?: Layouts) {
  const { root, shell } = await startShell()
  shell.tenant = TENANT
  const fake = fakeUsage()
  const served = await serveProtocol(root, usageProtocol, fake.client)
  await root.plugin(
    createUsageUiModule({
      sessionSide,
      sessionStatus,
      ...(layouts === undefined ? {} : { layouts }),
    }),
  )
  return { root, shell, fake, withdraw: () => served.dispose() }
}

const anchored = (shell: ReferenceShell, anchor: string) =>
  shell.items('attached').filter(item => item.anchor === anchor)

/** The status item of a session drawn over a usage client whose occupancy answer is `occupancy`. */
async function statusWith(occupancy: () => Answer | Promise<never>) {
  const { root, shell } = await startShell()
  shell.tenant = TENANT
  const answer = (call: Call) =>
    call.operation === 'read-context-occupancy' ? (occupancy() as Answer) : undefined
  await serveProtocol(root, usageProtocol, fakeUsage(answer).client)
  await root.plugin(createUsageUiModule({ sessionSide, sessionStatus }))
  render(<>{anchored(shell, 'session.status')[0]?.render({ scope: TENANT, subject: SESSION })}</>)
  await settle()
  return document.querySelector<HTMLElement>('.usage-panel[data-position="status"]')
}

const known = (percent: string, compactAtPercent: string | null): Answer => ({
  outcome: 'succeeded',
  body: { ...KNOWN_OCCUPANCY, percent, compactAtPercent },
})

describe('the usage interface module in its three places (C27)', () => {
  it('needs the usage protocol at usage/v1, and is pinned to it while it is served', async () => {
    const { shell } = await mounted()
    expect(shell.adoption('usage-ui')).toMatchObject({
      kind: 'adopted',
      bindings: { usage: { key: 'usage/v1' } },
    })
  })

  it('puts the usage page, a session side tab and a session status item', async () => {
    const { shell } = await mounted()
    expect(shell.items('pages').map(page => [page.id, page.title, page.icon])).toEqual([
      [USAGE_PAGE, '用量', 'overview'],
    ])
    expect(anchored(shell, 'session.side').map(item => [item.id, item.label])).toEqual([
      [USAGE_IN_SESSION, '用量'],
    ])
    expect(anchored(shell, 'session.status').map(item => item.id)).toEqual([USAGE_STATUS])
  })

  it('declares its six parts once the protocol is served', async () => {
    const { shell } = await mounted()
    const read = partsOn(shell.registry())
    expect(read.kind === 'read' && read.conflicts).toEqual([])
    expect(
      read.kind === 'read' && read.parts.map(part => [part.name, part.within ?? null]),
    ).toEqual([
      ['usage.card', 'usage.panel'],
      ['usage.occupancy', null],
      ['usage.page', 'shell.workspace.page'],
      ['usage.panel', null],
      ['usage.panel.bar', 'usage.panel'],
      ['usage.panel.menu', 'usage.panel.bar'],
    ])
  })

  it('draws the tenant panel on the page and the occupancy in the status of a session', async () => {
    const { shell, fake } = await mounted()
    render(<>{shell.items('pages')[0]?.render({ scope: TENANT })}</>)
    await settle()
    expect(screen.getByRole('heading', { name: '用量' })).not.toBeNull()
    expect(document.querySelector('.usage-panel[data-position="tenant"]')).not.toBeNull()
    const on = (name: string) => document.querySelectorAll(`[data-omne-part="${name}"]`)
    expect(on('usage.page')[0]?.classList.contains('usage-page')).toBe(true)
    expect(on('usage.panel')).toHaveLength(1)
    expect(on('usage.panel')[0]?.closest('[data-omne-part="usage.page"]')).not.toBeNull()
    expect(on('usage.panel.bar')[0]?.classList.contains('usage-panel-bar')).toBe(true)
    expect(on('usage.panel.menu')[0]?.getAttribute('aria-label')).toBe('更多')
    expect(on('usage.card')[0]?.classList.contains('usage-card')).toBe(true)
    expect(document.querySelectorAll('svg.recharts-surface').length).toBeGreaterThan(0)
    expect(
      fake.calls.some(call => (call.body['scope'] as { kind: string }).kind === 'tenant'),
    ).toBe(true)
    cleanup()
    render(<>{anchored(shell, 'session.status')[0]?.render({ scope: TENANT, subject: SESSION })}</>)
    await settle()
    expect(document.querySelector('.usage-ring')?.getAttribute('aria-label')).toMatch(
      /^上下文 0\.75%，/u,
    )
    expect(
      document
        .querySelector('[data-omne-part="usage.occupancy"]')
        ?.classList.contains('usage-ring'),
    ).toBe(true)
    expect(
      document.querySelector('[data-omne-part="usage.panel"]')?.getAttribute('data-position'),
    ).toBe('status')
    expect(document.querySelector('[data-omne-part="usage.panel.bar"]')).toBeNull()
    expect(
      document.querySelector('.usage-panel[data-position="status"] .usage-panel-bar'),
    ).toBeNull()
    expect(fake.calls.at(-1)).toMatchObject({
      operation: 'read-context-occupancy',
      body: { session: SESSION },
    })
  })

  it('draws the cards the layout names across the session tab', async () => {
    const { shell } = await mounted(SINGLE_CARDS)
    render(<>{anchored(shell, 'session.side')[0]?.render({ scope: TENANT, subject: SESSION })}</>)
    await settle()
    expect(
      [
        ...document.querySelectorAll<HTMLElement>(
          '.usage-panel[data-position="session"] .usage-card',
        ),
      ].map(card => [card.dataset['widget'], card.dataset['width']]),
    ).toEqual([
      ['usage.summary', '3'],
      ['usage.tokens', '3'],
      ['usage.by-model', '3'],
    ])
    expect(
      document.querySelector(
        '.usage-panel[data-position="session"] .usage-card[data-widget="usage.summary"]',
      )?.textContent,
    ).toContain('0.012 USD')
  })

  it('writes the summary in a session’s side as a table of facts, name at the left and value at the right, and keeps the row of figures on the page', async () => {
    const { shell } = await mounted(SINGLE_CARDS)
    render(<>{anchored(shell, 'session.side')[0]?.render({ scope: TENANT, subject: SESSION })}</>)
    await settle()
    const side = document.querySelector('.usage-panel[data-position="session"]')
    const facts = side?.querySelector('.usage-card[data-widget="usage.summary"] dl.fact-list')
    expect(facts?.getAttribute('aria-label')).toBe('概览')
    expect([...(facts?.querySelectorAll('dt') ?? [])].map(term => term.textContent)).toEqual([
      '费用',
      'Token（输入与输出）',
      '模型请求',
      '缓存命中率',
      '首字延迟（中位）',
    ])
    // A session's usage covers the sessions it dispatched; its side says so beside the cost.
    expect([...(facts?.querySelectorAll('dd') ?? [])].map(value => value.textContent)).toEqual([
      '0.012 USD含它派出的子代理；1 笔费用不知道',
      '3,600',
      '3',
      '25%',
      '0.3 秒',
    ])
    expect(side?.querySelector('.omne-stat')).toBeNull()
    cleanup()
    render(<>{shell.items('pages')[0]?.render({ scope: TENANT })}</>)
    await settle()
    expect(
      document.querySelectorAll('.usage-panel[data-position="tenant"] .omne-stat'),
    ).toHaveLength(5)
    expect(document.querySelector('.usage-panel[data-position="tenant"] .fact-list')).toBeNull()
  })

  it('in the status, a known occupancy is a small ring with no words; what it is, as of when, is in its hint', async () => {
    const status = await statusWith(() => ({ outcome: 'succeeded', body: KNOWN_OCCUPANCY }))
    const ring = status?.querySelector<HTMLElement>('.usage-ring')
    const said = ring?.getAttribute('aria-label') ?? ''
    expect(said).toMatch(
      /^上下文 0\.75%，截至上一次请求（\d{2}\/\d{2} \d{2}:\d{2} · openai\/gpt-5\.6-sol）$/u,
    )
    expect(ring?.getAttribute('role')).toBe('img')
    expect(ring?.tabIndex).toBe(0)
    expect(status?.textContent).toBe('')
    const fill =
      ring?.querySelector('.omne-share-ring-fill')?.getAttribute('stroke-dasharray') ?? ''
    expect(Number(fill.split(' ')[0])).toBeCloseTo((0.75 / 100) * 2 * Math.PI * 5, 5)
    expect(ring?.dataset['tone']).toBeUndefined()
  })

  it('fills the ring no further than full when the share is past 100%', async () => {
    const status = await statusWith(() => known('120', null))
    const fill =
      status?.querySelector('.omne-share-ring-fill')?.getAttribute('stroke-dasharray') ?? ''
    expect(Number(fill.split(' ')[0])).toBeCloseTo(2 * Math.PI * 5, 5)
  })

  it.each([
    ['past the compaction mark', '80.5', '80', 'caution'],
    ['past 100% with no mark', '120', null, 'caution'],
    ['at the compaction mark', '80', '80', undefined],
    ['at 100% with no mark', '100', null, undefined],
  ])('the ring is amber %s, else faint', async (_case, percent, mark, tone) => {
    const status = await statusWith(() => known(percent, mark))
    expect(status?.querySelector<HTMLElement>('.usage-ring')?.dataset['tone']).toBe(tone)
  })

  it.each([
    ['there is no request yet', () => ({ outcome: 'succeeded', body: { kind: 'none-yet' } })],
    [
      'the usage is unknown',
      () => ({ outcome: 'succeeded', body: { kind: 'unknown', reason: 'usage-unknown' } }),
    ],
    [
      'the window is unknown',
      () => ({ outcome: 'succeeded', body: { kind: 'unknown', reason: 'window-unknown' } }),
    ],
    ['the read is refused', () => ({ outcome: 'denied' })],
    ['the read is still on its way', () => new Promise<never>(() => {})],
  ])('draws nothing in the status when %s', async (_case, occupancy) => {
    const status = await statusWith(occupancy as () => Answer | Promise<never>)
    expect(status).not.toBeNull()
    expect(status?.textContent).toBe('')
    expect(
      status?.querySelector('.usage-ring, .usage-percent, [role="img"], svg, [role="status"]'),
    ).toBeNull()
  })

  it('keeps its page without the usage protocol, and puts the session side and status only while it is served', async () => {
    const { root, shell } = await startShell()
    await root.plugin(createUsageUiModule({ sessionSide, sessionStatus }))
    const there = () => [
      shell.items('pages').map(page => page.id),
      anchored(shell, 'session.side').length + anchored(shell, 'session.status').length,
    ]
    expect(there()).toEqual([[USAGE_PAGE], 0])
    expect(shell.adoption('usage-ui')).toMatchObject({ kind: 'unavailable' })
    const fake = fakeUsage()
    const served = await serveProtocol(root, usageProtocol, fake.client)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(there()).toEqual([[USAGE_PAGE], 2])
    await served.dispose()
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(there()).toEqual([[USAGE_PAGE], 0])
    await serveProtocol(root, usageProtocol, fake.client)
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(there()).toEqual([[USAGE_PAGE], 2])
  })

  it('draws nothing in a place without a tenant', async () => {
    const { shell } = await mounted()
    expect(shell.items('pages')[0]?.render({ scope: undefined })).toBeNull()
    expect(
      anchored(shell, 'session.side')[0]?.render({ scope: undefined, subject: SESSION }),
    ).toBeNull()
    expect(
      anchored(shell, 'session.status')[0]?.render({ scope: undefined, subject: SESSION }),
    ).toBeNull()
  })

  it('keeps its places and points under names that do not change', () => {
    expect([USAGE_PAGE, USAGE_IN_SESSION, USAGE_STATUS]).toEqual([
      'usage',
      'usage',
      'usage.occupancy',
    ])
    expect([usageWidget.name, usagePresentation.name]).toEqual([
      'usage.widget',
      'usage.presentation',
    ])
  })

  it('says it is reading until the answer comes', async () => {
    const { root, shell } = await startShell()
    shell.tenant = TENANT
    await serveProtocol(
      root,
      usageProtocol,
      fakeUsage(() => new Promise<never>(() => {}) as never).client,
    )
    await root.plugin(createUsageUiModule({ sessionSide, sessionStatus }))
    render(<>{shell.items('pages')[0]?.render({ scope: TENANT })}</>)
    await settle()
    expect(document.querySelector('.usage-card[data-widget="usage.spent"]')?.textContent).toBe(
      '用了多少正在读取用了多少',
    )
  })

  it('reads the occupancy of the session the status item is given now', async () => {
    const { shell, fake } = await mounted()
    const item = anchored(shell, 'session.status')[0]
    const view = render(<>{item?.render({ scope: TENANT, subject: SESSION })}</>)
    await settle()
    view.rerender(<>{item?.render({ scope: TENANT, subject: 'b'.repeat(64) })}</>)
    await settle()
    expect(
      fake.calls
        .filter(call => call.operation === 'read-context-occupancy')
        .map(call => call.body['session']),
    ).toEqual([SESSION, 'b'.repeat(64)])
  })
})
