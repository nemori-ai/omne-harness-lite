// @vitest-environment happy-dom
import { readTenantText } from '@omne-harness/public-contract'
import type { AssetsProtocol, AssetRowView } from '@omne-harness/assets-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { StrictMode } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AssetReferenceControl, assetReferenceValue } from '../src/view/asset-reference-control.tsx'

const tenant = readTenantText(
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}',
)!

const exa = {
  category: 'web-search',
  name: 'Exa',
  version: '1',
  selection: 'follow',
  enabled: true,
  holding: 'opaque',
  origin: 'official',
  summary: null,
  settingsHolding: { providerId: 'official/web-search/Exa', definitionId: 'Exa' },
} as AssetRowView
const base = {
  title: '搜索引擎',
  schema: { kind: 'object', entries: [] } as const,
  disabled: false,
  change: vi.fn(),
}
const config = {
  category: 'web-search',
  defaultName: 'Exa',
  labels: {
    subject: '搜索引擎',
    placeholder: '选择搜索引擎',
    default: '官方 Exa（默认）',
    missing: '原选择不在当前列表',
    stale: '列表暂时读不出',
    unavailable: '原选择已不可用，尚未改选其他搜索引擎。',
  },
}
function client(rows: readonly AssetRowView[]) {
  return {
    'list-assets': vi.fn(async () => ({
      outcome: 'succeeded',
      body: { items: rows, next: null, completeness: 'complete' },
    })),
    observe: {
      'observe-assets': (_body: unknown, { signal }: { signal: AbortSignal }) =>
        (async function* () {
          await new Promise<void>(resolve =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          )
          yield undefined
        })(),
    },
  } as unknown as ClientOf<AssetsProtocol>
}
afterEach(cleanup)
Object.assign(Element.prototype, {
  animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
})

describe('Web asset setting control', () => {
  it('shows only engine selection and opens the exact default Exa asset', async () => {
    const open = vi.fn()
    render(
      <StrictMode>
        <AssetReferenceControl
          {...config}
          client={client([exa])}
          tenant={tenant}
          subject={{ ...base, value: undefined }}
          open={open}
        />
      </StrictMode>,
    )
    await vi.waitFor(() =>
      expect(screen.getByRole('combobox').hasAttribute('disabled')).toBe(false),
    )
    expect(screen.getAllByRole('combobox')).toHaveLength(1)
    expect(screen.queryByRole('textbox')).toBeNull()
    await act(async () => screen.getByRole('button', { name: '打开Exa资产设置' }).click())
    expect(open).toHaveBeenCalledWith('Exa')
  })
  it('keeps the original identity visible after its holding disappears', async () => {
    const choice = {
      ...exa,
      name: 'Private search',
      settingsHolding: { providerId: 'tenant/A', definitionId: 'A' },
    } as AssetRowView
    render(
      <AssetReferenceControl
        {...config}
        client={client([exa])}
        tenant={tenant}
        subject={{ ...base, value: assetReferenceValue(choice, tenant) }}
        open={vi.fn()}
      />,
    )
    await vi.waitFor(() =>
      expect(screen.getByText('原选择已不可用，尚未改选其他搜索引擎。')).toBeTruthy(),
    )
    expect(base.change).not.toHaveBeenCalled()
  })
  it('does not recognize another tenant selection as the local holding', async () => {
    const other = readTenantText(
      '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000002"}',
    )!
    render(
      <AssetReferenceControl
        {...config}
        client={client([exa])}
        tenant={other}
        subject={{ ...base, value: assetReferenceValue(exa, tenant) }}
        open={vi.fn()}
      />,
    )
    await vi.waitFor(() =>
      expect(screen.getByText('原选择已不可用，尚未改选其他搜索引擎。')).toBeTruthy(),
    )
    expect(base.change).not.toHaveBeenCalled()
  })
})

it('keeps the subscription when the same tenant is decoded again', async () => {
  const api = client([exa])
  const subject = { ...base, value: undefined }
  const props = { ...config, client: api, tenant, subject, open: vi.fn() }
  const view = render(<AssetReferenceControl {...props} />)
  await vi.waitFor(() => expect(screen.getByRole('combobox').hasAttribute('disabled')).toBe(false))
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  const before = vi.mocked(api['list-assets']).mock.calls.length
  const decoded = readTenantText(
    '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}',
  )!
  view.rerender(<AssetReferenceControl {...props} tenant={decoded} />)
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
  expect(vi.mocked(api['list-assets']).mock.calls.length).toBe(before)
})

it('rereads a missing settings identity when the picker opens again', async () => {
  const { settingsHolding: _, ...withoutHolding } = exa
  const api = client([withoutHolding])
  render(
    <AssetReferenceControl
      {...config}
      client={api}
      tenant={tenant}
      subject={{ ...base, value: undefined }}
      open={vi.fn()}
    />,
  )
  await vi.waitFor(() => expect(screen.getByRole('combobox').hasAttribute('disabled')).toBe(false))
  const before = vi.mocked(api['list-assets']).mock.calls.length
  vi.mocked(api['list-assets']).mockResolvedValue({
    outcome: 'succeeded',
    body: { items: [exa], next: null, completeness: 'complete' },
  })
  await act(async () => fireEvent.keyDown(screen.getByRole('combobox'), { key: 'ArrowDown' }))
  await vi.waitFor(() =>
    expect(vi.mocked(api['list-assets']).mock.calls.length).toBeGreaterThan(before),
  )
  await vi.waitFor(() =>
    expect(
      screen.getByRole('option', { name: 'Exa', exact: true }).hasAttribute('aria-disabled'),
    ).toBe(false),
  )
})
