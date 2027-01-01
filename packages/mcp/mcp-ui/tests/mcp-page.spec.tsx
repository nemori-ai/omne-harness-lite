// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeAll, expect, it } from 'vitest'
import { McpPage, type McpAssetAction } from '../src/index.ts'
import { stubAnimation } from './fixtures/dom-stubs.ts'
import {
  TENANT,
  endpoint,
  fakeGovernance,
  otherRow,
  permissionRow,
  readOf,
} from './fixtures/fake-governance.tsx'

beforeAll(stubAnimation)

afterEach(cleanup)

const EMPTY = '接进来的 MCP 接入点会列在这里。'

async function openMenu(): Promise<HTMLElement> {
  fireEvent.pointerDown(screen.getByRole('button', { name: '更多' }), { button: 0, ctrlKey: false })
  return screen.findByRole('menu')
}

function shown(rows = [permissionRow(), otherRow('target', 'ordinary')]) {
  const fake = fakeGovernance(readOf(endpoint('context7', rows)))
  render(<McpPage governance={fake.governance} tenant={TENANT} status={null} />)
  return fake
}

it('M1 opens the mcp category of the tenant the shell gives, and closes it when the page goes', () => {
  const fake = fakeGovernance({ kind: 'reading' })
  const view = render(<McpPage governance={fake.governance} tenant={TENANT} status={null} />)
  expect(fake.opened).toEqual([`mcp ${TENANT}`])
  view.unmount()
  expect(fake.calls).toEqual(['close'])
})

it('M18 the endpoint the assets page points at: the page goes to it and focuses its name', () => {
  const fake = fakeGovernance(
    readOf(
      endpoint('context7', [permissionRow()]),
      endpoint('docs', [permissionRow({ key: 'd' })]),
    ),
  )
  const went: string[] = []
  const scroll = HTMLElement.prototype.scrollIntoView
  HTMLElement.prototype.scrollIntoView = function (this: HTMLElement) {
    went.push(this.getAttribute('aria-label') ?? '')
  }
  try {
    render(<McpPage governance={fake.governance} tenant={TENANT} status={null} asset="docs" />)
  } finally {
    HTMLElement.prototype.scrollIntoView = scroll
  }
  expect(went).toEqual(['docs'])
  expect(document.activeElement?.textContent).toBe('docs')
})

it('M19 an endpoint the page does not list: nothing moves', () => {
  const fake = fakeGovernance(readOf(endpoint('context7', [permissionRow()])))
  render(<McpPage governance={fake.governance} tenant={TENANT} status={null} asset="docs" />)
  expect(document.activeElement).toBe(document.body)
})

it('M17 another tenant: the old view is closed and the new tenant opened', () => {
  const fake = fakeGovernance({ kind: 'reading' })
  const other = TENANT.replace('acc_00000000000000000000000001', 'acc_00000000000000000000000002')
  const view = render(<McpPage governance={fake.governance} tenant={TENANT} status={null} />)
  view.rerender(<McpPage governance={fake.governance} tenant={other} status={null} />)
  expect(fake.opened).toEqual([`mcp ${TENANT}`, `mcp ${other}`])
  expect(fake.calls).toEqual(['close'])
})

it('M2 still reading: says so', () => {
  const fake = fakeGovernance({ kind: 'reading' })
  render(<McpPage governance={fake.governance} tenant={TENANT} status={null} />)
  expect(screen.getByText('正在读取 MCP 的接入点……')).toBeTruthy()
  expect(screen.queryByText(EMPTY)).toBeNull()
})

it('M3 the port cannot read: the reason as given, and a retry that reads again', () => {
  const fake = fakeGovernance({
    kind: 'unreadable',
    notice: { kind: 'unavailable', text: '资产的依据暂时取不到。' },
  })
  render(<McpPage governance={fake.governance} tenant={TENANT} status={null} />)
  expect(screen.getByRole('alert').textContent).toContain('资产的依据暂时取不到。')
  expect(screen.queryByText(EMPTY)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: '重试' }))
  expect(fake.calls).toEqual(['read'])
})

it('M4 read and no endpoint: says where endpoints will be listed', () => {
  const fake = fakeGovernance(readOf())
  render(<McpPage governance={fake.governance} tenant={TENANT} status={null} />)
  expect(screen.getByText(EMPTY)).toBeTruthy()
})

it('M5 one block per endpoint: every item, the call permission first, is the default part', () => {
  const fake = fakeGovernance(
    readOf(
      endpoint('context7', [
        otherRow('target', 'ordinary'),
        permissionRow(),
        otherRow('credential', 'secret'),
      ]),
      endpoint('docs', [
        permissionRow({ key: 'docs-permission' }),
        otherRow('docs-target', 'ordinary'),
      ]),
    ),
  )
  render(<McpPage governance={fake.governance} tenant={TENANT} status={null} />)
  expect(screen.getAllByRole('heading', { level: 3 }).map(node => node.textContent)).toEqual([
    'context7',
    'docs',
  ])
  const defaults = [...document.querySelectorAll('[data-default-row]')].map(node =>
    node.getAttribute('data-default-row'),
  )
  expect(defaults).toEqual(['permission', 'target', 'credential', 'docs-permission', 'docs-target'])
  const permission = document.querySelector('[data-omne-part="mcp.endpoint.permission"]')
  expect(permission?.querySelector('[data-default-row="permission"]')).not.toBeNull()
  expect(document.querySelector('[role="group"][aria-label="调用这个接入点的动作"]')).toBeNull()
  expect(screen.queryByText(EMPTY)).toBeNull()
})

it('M5b a call permission no governance declaration interprets now has no place on the page', () => {
  const view = { ...permissionRow().view, undeclared: true }
  const rows = [permissionRow({ view }), otherRow('target', 'ordinary')]
  const fake = fakeGovernance(readOf(endpoint('context7', rows)))
  render(<McpPage governance={fake.governance} tenant={TENANT} status={null} />)
  expect(document.querySelector('[data-omne-part="mcp.endpoint.permission"]')).toBeNull()
  expect(document.querySelectorAll('[data-default-row]')).toHaveLength(1)
})

const withAsset = (
  asset: Partial<{ enabled: boolean; origin: 'customized' | 'official' }>,
  action: McpAssetAction = { kind: 'none' },
) => {
  const read = readOf(endpoint('context7', [permissionRow()]))
  return {
    ...read,
    assets: {
      kind: 'read' as const,
      entries: [
        {
          row: { name: 'context7', enabled: true, origin: 'customized' as const, ...asset },
          action,
        },
      ],
    },
  }
}

it('M6 the ⋯ of an endpoint disables it at once; 移除… asks once in the impact panel, focus on 不移除, and sends only on 确认移除', async () => {
  const fake = shown()
  let menu = await openMenu()
  await act(async () => {
    fireEvent.click(within(menu).getByRole('menuitem', { name: '禁用' }))
  })
  expect(fake.calls).toEqual(['setEnabled context7 false'])
  menu = await openMenu()
  await act(async () => {
    fireEvent.click(within(menu).getByRole('menuitem', { name: '移除…' }))
  })
  const dialog = within(await screen.findByRole('dialog', { name: '移除「context7」' }))
  expect(dialog.getByText(/移除不能撤销/u)).toBeTruthy()
  expect(document.activeElement).toBe(dialog.getByRole('button', { name: '不移除' }))
  expect(fake.calls).toEqual(['setEnabled context7 false'])
  fireEvent.click(dialog.getByRole('button', { name: '不移除' }))
  expect(fake.calls).toEqual(['setEnabled context7 false'])
  menu = await openMenu()
  await act(async () => {
    fireEvent.click(within(menu).getByRole('menuitem', { name: '移除…' }))
  })
  const again = within(await screen.findByRole('dialog', { name: '移除「context7」' }))
  fireEvent.click(again.getByRole('button', { name: '确认移除' }))
  expect(fake.calls).toEqual(['setEnabled context7 false', 'remove context7'])
})

it('M6b once a removed endpoint leaves the list, focus lands on the one now in its place, or the last', async () => {
  const fake = fakeGovernance(
    readOf(
      endpoint('alpha', [permissionRow({ key: 'a' })]),
      endpoint('beta', [permissionRow({ key: 'b' })]),
      endpoint('gamma', [permissionRow({ key: 'c' })]),
    ),
  )
  render(<McpPage governance={fake.governance} tenant={TENANT} status={null} />)
  const removeVia = async (name: string) => {
    const section = within(screen.getByRole('region', { name }))
    fireEvent.pointerDown(section.getByRole('button', { name: '更多' }), {
      button: 0,
      ctrlKey: false,
    })
    const menu = await screen.findByRole('menu')
    await act(async () => {
      fireEvent.click(within(menu).getByRole('menuitem', { name: '移除…' }))
    })
    const dialog = within(await screen.findByRole('dialog', { name: `移除「${name}」` }))
    fireEvent.click(dialog.getByRole('button', { name: '确认移除' }))
  }
  await removeVia('beta')
  act(() =>
    fake.show(
      readOf(
        endpoint('alpha', [permissionRow({ key: 'a' })]),
        endpoint('gamma', [permissionRow({ key: 'c' })]),
      ),
    ),
  )
  expect(document.activeElement).toBe(
    within(screen.getByRole('region', { name: 'gamma' })).getByRole('button', { name: '更多' }),
  )
  await removeVia('gamma')
  act(() => fake.show(readOf(endpoint('alpha', [permissionRow({ key: 'a' })]))))
  expect(document.activeElement).toBe(
    within(screen.getByRole('region', { name: 'alpha' })).getByRole('button', { name: '更多' }),
  )
  expect(fake.calls).toEqual(['remove beta', 'remove gamma'])
})

it('M7 a disabled endpoint says so and its ⋯ enables it; one the deployment brought has no ⋯', async () => {
  const fake = fakeGovernance(withAsset({ enabled: false }))
  render(<McpPage governance={fake.governance} tenant={TENANT} status={null} />)
  expect(screen.getByText('已禁用')).toBeTruthy()
  const menu = await openMenu()
  await act(async () => {
    fireEvent.click(within(menu).getByRole('menuitem', { name: '启用' }))
  })
  expect(fake.calls).toEqual(['setEnabled context7 true'])
  cleanup()
  const official = fakeGovernance(withAsset({ origin: 'official' }))
  render(<McpPage governance={official.governance} tenant={TENANT} status={null} />)
  expect(screen.queryByRole('button', { name: '更多' })).toBeNull()
})

it('M8 an action in flight closes the ⋯; refused says why; unknown says so with a confirm of the same action', () => {
  const notice = { kind: 'unknown', text: '没等到结果，这次改动可能已经生效。' } as const
  const fake = fakeGovernance(withAsset({}, { kind: 'submitting' }))
  render(<McpPage governance={fake.governance} tenant={TENANT} status={null} />)
  expect((screen.getByRole('button', { name: '更多' }) as HTMLButtonElement).disabled).toBe(true)
  act(() =>
    fake.show(withAsset({}, { kind: 'refused', notice: { kind: 'refused', text: '不许移除。' } })),
  )
  expect(screen.getByRole('alert').textContent).toContain('不许移除。')
  act(() => fake.show(withAsset({}, { kind: 'unknown', confirming: false, notice })))
  fireEvent.click(screen.getByRole('button', { name: '再确认一次' }))
  expect(fake.calls).toEqual(['confirmAsset context7'])
})

it('M15 the list is partial: says so above the endpoints; with none read, it does not claim there are none', () => {
  const partial = '有的来源暂时读不到，接入点可能不全。'
  const fake = fakeGovernance({ ...readOf(endpoint('context7', [permissionRow()])), partial: true })
  render(<McpPage governance={fake.governance} tenant={TENANT} status={null} />)
  const notice = screen.getByRole('alert')
  expect(notice.textContent).toContain(partial)
  expect(notice.closest<HTMLElement>('[data-inline-notice]')?.dataset['tone']).toBe('caution')
  expect(screen.getByRole('heading', { level: 3, name: 'context7' })).toBeTruthy()
  cleanup()
  const none = fakeGovernance({ ...readOf(), partial: true })
  render(<McpPage governance={none.governance} tenant={TENANT} status={null} />)
  expect(screen.getByText(partial)).toBeTruthy()
  expect(screen.queryByText(EMPTY)).toBeNull()
})

it('M16 the snapshot changes: the page follows', () => {
  const fake = fakeGovernance({ kind: 'reading' })
  render(<McpPage governance={fake.governance} tenant={TENANT} status={null} />)
  act(() => fake.show(readOf()))
  expect(screen.getByText(EMPTY)).toBeTruthy()
})

it('P0 each part of the page is on its own element', () => {
  shown()
  const on = (name: string) => document.querySelectorAll(`[data-omne-part="${name}"]`)
  expect(on('mcp.page')[0]?.classList.contains('mcp-page')).toBe(true)
  expect(on('mcp.endpoint')[0]?.classList.contains('mcp-endpoint')).toBe(true)
  expect(
    on('mcp.endpoint.permission')[0]?.querySelector('[data-default-row="permission"]'),
  ).not.toBeNull()
})

it('P-hint the empty page says where one is added', async () => {
  const { governance } = fakeGovernance(readOf())
  render(<McpPage governance={governance} tenant={TENANT} status={null} />)
  expect(
    await screen.findByText('用「新建」填它的地址，或者在会话里让 agent 帮你接。'),
  ).toBeTruthy()
})
